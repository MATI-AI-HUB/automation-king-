import { GoogleGenAI } from '@google/genai';
import { getDecryptedAiProviderKey } from './memory.ts';
import type { AiProviderId, ProviderAttemptTrace } from './types.ts';

/**
 * Runtime Multi-Provider AI Failover Chain.
 *
 * All five providers execute identically on server-side routes (never browser bundles):
 *   1. `gemini`     — @google/genai Interactions API (`gemini-2.5-flash` default)
 *   2. `groq`       — OpenAI-compatible Chat Completions (`https://api.groq.com/openai/v1/chat/completions`)
 *   3. `openrouter` — OpenAI-compatible Chat Completions (`https://openrouter.ai/api/v1/chat/completions`)
 *   4. `meta`       — Meta Llama OpenAI-compatible endpoint (`https://api.llama.com/compat/v1/chat/completions`)
 *   5. `agnes`      — Agnes AI OpenAI-compatible Hub (`https://apihub.agnes-ai.com/v1/chat/completions`)
 */
export const AI_FAILOVER_CHAIN: readonly AiProviderId[] = [
  'gemini',
  'groq',
  'openrouter',
  'meta',
  'agnes',
] as const;

const MAX_DIAGNOSTIC_HISTORY = 40;
const recentDiagnostics: ProviderAttemptTrace[] = [];
const modelCooldownUntil = new Map<string, number>();

function modelCooldownKey(provider: AiProviderId, model: string): string {
  return `${provider}:${model}`;
}
function isModelCoolingDown(provider: AiProviderId, model: string): boolean {
  const until = modelCooldownUntil.get(modelCooldownKey(provider, model));
  if (!until) return false;
  if (Date.now() >= until) { modelCooldownUntil.delete(modelCooldownKey(provider, model)); return false; }
  return true;
}
function setModelCooldown(provider: AiProviderId, model: string, minutes: number): void {
  if (minutes > 0) modelCooldownUntil.set(modelCooldownKey(provider, model), Date.now() + minutes * 60_000);
}
export function getProviderCandidateModels(provider: AiProviderId, env: NodeJS.ProcessEnv = process.env): string[] {
  const dedupe = (items: Array<string | undefined>): string[] => {
    const out: string[] = [];
    for (const raw of items) { const m = raw?.trim(); if (m && !out.includes(m)) out.push(m); }
    return out;
  };
  const extra = (v?: string) => (v ? v.split(',').map((s) => s.trim()) : []);
  switch (provider) {
    case 'gemini': return dedupe([env.GEMINI_MODEL || 'gemini-2.5-flash', ...extra(env.GEMINI_FALLBACK_MODELS), 'gemini-2.5-flash', 'gemini-2.5-flash-lite']);
    case 'groq': return dedupe([env.GROQ_MODEL, ...extra(env.GROQ_FALLBACK_MODELS), 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
    case 'openrouter': return dedupe([env.OPENROUTER_MODEL, ...extra(env.OPENROUTER_FALLBACK_MODELS), 'google/gemma-4-31b-it:free', 'z-ai/glm-5.3:free', 'google/gemma-4-26b-a4b-it:free']);
    case 'meta': return dedupe([env.META_LLAMA_MODEL || 'Llama-3.3-70B-Instruct', ...extra(env.META_FALLBACK_MODELS)]);
    case 'agnes': return dedupe([env.AGNES_AI_MODEL || 'agnes-3.0-flash', ...extra(env.AGNES_FALLBACK_MODELS)]);
  }
}

export interface AiRouterDeps {
  fetchImpl?: typeof fetch;
  keyResolver?: (provider: AiProviderId, tenantId?: string) => string | null;
  env?: NodeJS.ProcessEnv;
  geminiRunner?: (params: {
    apiKey: string;
    model: string;
    input: string;
    systemInstruction?: string;
    jsonSchema?: Record<string, unknown>;
    useGoogleSearch?: boolean;
  }) => Promise<{
    outputText: string;
    citations?: Array<{ name: string; url: string; relevance_score: number }>;
  }>;
}

export interface AiCitationItem {
  name: string;
  url: string;
  relevance_score: number;
}

export interface AiCompletionResult {
  text: string;
  providerUsed: AiProviderId;
  modelUsed: string;
  traces: ProviderAttemptTrace[];
  citations: AiCitationItem[];
}

function sanitizeErrorReason(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw ?? 'Unknown provider error');
  // Redact any accidental credential tokens or query keys from error strings
  return msg
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/(sk-|gsk_|or-)[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]')
    .slice(0, 240);
}

function recordDiagnostic(trace: ProviderAttemptTrace): void {
  recentDiagnostics.unshift(trace);
  if (recentDiagnostics.length > MAX_DIAGNOSTIC_HISTORY) {
    recentDiagnostics.length = MAX_DIAGNOSTIC_HISTORY;
  }
}

export function getRecentAiProviderDiagnostics(limit = 20): ProviderAttemptTrace[] {
  return recentDiagnostics.slice(0, Math.max(1, Math.min(limit, MAX_DIAGNOSTIC_HISTORY)));
}

export function clearAiProviderDiagnostics(): void {
  recentDiagnostics.length = 0;
  modelCooldownUntil.clear();
}

/**
 * Validates that an overridden base URL is HTTPS and not targeting localhost / private ranges (SSRF protection).
 */
export function resolveSafeOpenAiEndpoint(
  configuredBaseUrl: string | undefined,
  defaultBaseUrl: string,
): string {
  const candidate = (configuredBaseUrl?.trim() || defaultBaseUrl).replace(/\/+$/, '');
  const fullUrl = candidate.endsWith('/chat/completions')
    ? candidate
    : `${candidate}/chat/completions`;
  const parsed = new URL(fullUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Unsafe provider endpoint protocol "${parsed.protocol}" (HTTPS required).`);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host === '169.254.169.254' ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error(`Blocked private/loopback provider host "${host}".`);
  }
  return fullUrl;
}

export function resolveProviderApiKey(
  provider: AiProviderId,
  env: NodeJS.ProcessEnv = process.env,
  tenantId?: string,
): string | null {
  const envLookup: Record<AiProviderId, Array<string | undefined>> = {
    gemini: [env.GEMINI_API_KEY],
    groq: [env.GROQ_API_KEY],
    openrouter: [env.OPENROUTER_API_KEY],
    meta: [env.META_LLAMA_API_KEY, env.META_API_KEY],
    agnes: [env.AGNES_API_KEY, env.AGNES_AI_KEY],
  };

  for (const val of envLookup[provider]) {
    if (val && val.trim().length > 0) {
      return val.trim();
    }
  }

  try {
    const vaulted = getDecryptedAiProviderKey(provider, tenantId);
    if (vaulted && vaulted.trim().length > 0) {
      return vaulted.trim();
    }
  } catch (err) {
    console.warn(`[aiRouter] Failed to read vaulted key for ${provider}:`, sanitizeErrorReason(err));
  }
  return null;
}

export function getConfiguredAiProviders(
  env: NodeJS.ProcessEnv = process.env,
  tenantId?: string,
): AiProviderId[] {
  return AI_FAILOVER_CHAIN.filter((p) => Boolean(resolveProviderApiKey(p, env, tenantId)));
}

export function hasAnyConfiguredAiProvider(
  env: NodeJS.ProcessEnv = process.env,
  tenantId?: string,
): boolean {
  return getConfiguredAiProviders(env, tenantId).length > 0;
}

export function getProviderConfig(
  provider: AiProviderId,
  env: NodeJS.ProcessEnv = process.env,
): { model: string; endpoint: string } {
  switch (provider) {
    case 'gemini':
      return {
        model: env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
        endpoint: 'https://generativelanguage.googleapis.com',
      };
    case 'groq':
      return {
        model: env.GROQ_MODEL?.trim() || 'openai/gpt-oss-120b',
        endpoint: resolveSafeOpenAiEndpoint(
          env.GROQ_BASE_URL,
          'https://api.groq.com/openai/v1',
        ),
      };
    case 'openrouter':
      return {
        model: env.OPENROUTER_MODEL?.trim() || 'google/gemma-4-31b-it:free',
        endpoint: resolveSafeOpenAiEndpoint(
          env.OPENROUTER_BASE_URL,
          'https://openrouter.ai/api/v1',
        ),
      };
    case 'meta':
      return {
        model: env.META_LLAMA_MODEL?.trim() || 'Llama-3.3-70B-Instruct',
        endpoint: resolveSafeOpenAiEndpoint(
          env.META_LLAMA_BASE_URL || env.META_AI_BASE_URL,
          'https://api.llama.com/compat/v1',
        ),
      };
    case 'agnes':
      return {
        model: env.AGNES_AI_MODEL?.trim() || 'agnes-3.0-flash',
        endpoint: resolveSafeOpenAiEndpoint(
          env.AGNES_AI_BASE_URL,
          'https://apihub.agnes-ai.com/v1',
        ),
      };
  }
}

/**
 * Parses JSON returned by either Gemini structured output or OpenAI-compatible models,
 * safely stripping optional markdown fences (```json ... ```) without failing.
 */
export function parseJsonWithFenceStrip<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(unwrapped) as T;
  } catch {
    const firstBrace = unwrapped.indexOf('{');
    const lastBrace = unwrapped.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(unwrapped.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('Model response did not contain valid JSON object.');
  }
}

async function defaultGeminiRunner(params: {
  apiKey: string;
  model: string;
  input: string;
  systemInstruction?: string;
  jsonSchema?: Record<string, unknown>;
  useGoogleSearch?: boolean;
}): Promise<{ outputText: string; citations: AiCitationItem[] }> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });

  const interaction = await ai.interactions.create({
    model: params.model,
    input: params.input,
    ...(params.systemInstruction ? { system_instruction: params.systemInstruction } : {}),
    ...(params.useGoogleSearch ? { tools: [{ type: 'google_search' }] } : {}),
    ...(params.jsonSchema
      ? {
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: params.jsonSchema,
          },
        }
      : {}),
    store: false,
  });

  const outputText = interaction.output_text?.trim() ?? '';
  if (!outputText) {
    throw new Error(`Gemini (${params.model}) returned empty output_text.`);
  }

  const citationMap = new Map<string, AiCitationItem>();
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !citationMap.has(ann.url)) {
              let hostName = ann.title || 'Verified News Source';
              try {
                const hostname = new URL(ann.url).hostname.replace(/^www\./, '');
                hostName = ann.title ? `${ann.title} (${hostname})` : hostname;
              } catch (urlErr) {
                console.warn('[aiRouter] Malformed citation URL skipped:', sanitizeErrorReason(urlErr));
              }
              citationMap.set(ann.url, {
                name: hostName.slice(0, 90),
                url: ann.url,
                relevance_score: Number((0.96 - citationMap.size * 0.03).toFixed(2)),
              });
            }
          }
        }
      }
    }
  }

  return { outputText, citations: Array.from(citationMap.values()) };
}

class ProviderHttpError extends Error {
  httpStatus: number;
  constructor(httpStatus: number, message: string) {
    super(message);
    this.httpStatus = httpStatus;
  }
}

async function callOpenAiCompatibleProvider(params: {
  provider: Exclude<AiProviderId, 'gemini'>;
  apiKey: string;
  model: string;
  endpoint: string;
  systemInstruction?: string;
  prompt: string;
  expectJson: boolean;
  jsonSchema?: Record<string, unknown>;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}): Promise<string> {
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  const systemParts: string[] = [];
  if (params.systemInstruction) {
    systemParts.push(params.systemInstruction);
  }
  if (params.expectJson && params.jsonSchema) {
    systemParts.push(
      `Reply ONLY with a single raw JSON object matching this exact schema:\n${JSON.stringify(
        params.jsonSchema,
      )}`,
    );
  } else if (params.expectJson) {
    systemParts.push('Reply ONLY with valid JSON.');
  }

  if (systemParts.length > 0) {
    messages.push({ role: 'system', content: systemParts.join('\n\n') });
  }
  messages.push({ role: 'user', content: params.prompt });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${params.apiKey}`,
  };
  if (params.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://banglarvoice24news.com';
    headers['X-Title'] = 'Banglar Voice 24News';
  }

  const res = await params.fetchImpl(params.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: params.model,
      messages,
      temperature: 0.2,
      ...(params.expectJson ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal: AbortSignal.timeout(params.timeoutMs),
  });

  if (!res.ok) {
    let errText = '';
    try {
      errText = await res.text();
    } catch {
      errText = res.statusText;
    }
    throw new ProviderHttpError(
      res.status,
      `${params.provider} HTTP ${res.status}: ${errText.slice(0, 160)}`,
    );
  }

  const payload = (await res.json()) as {
    choices?: Array<{
      message?: { content?: string | Array<{ type?: string; text?: string }> };
    }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  const text =
    typeof content === 'string'
      ? content.trim()
      : Array.isArray(content)
        ? content
            .map((part) => (part?.type === 'text' ? part.text ?? '' : ''))
            .join('')
            .trim()
        : '';

  if (!text) {
    throw new Error(`${params.provider} (${params.model}) returned empty completion.`);
  }
  return text;
}

/**
 * Executes an AI completion across the ordered multi-provider failover chain:
 * `gemini -> groq -> openrouter -> meta -> agnes`.
 * Never silently swallows provider failures — returns detailed `ProviderAttemptTrace[]`.
 */
export async function executeAiWithFailover(
  options: {
    task: 'text' | 'json' | 'grounded_search';
    prompt: string;
    systemInstruction?: string;
    jsonSchema?: Record<string, unknown>;
    useGoogleSearch?: boolean;
    timeoutMs?: number;
    chain?: readonly AiProviderId[];
    tenantId?: string;
  },
  deps: AiRouterDeps = {},
): Promise<AiCompletionResult> {
  return runFailoverCompletion(options as any);

  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const resolveKey =
    deps.keyResolver ?? ((p: AiProviderId, tid?: string) => resolveProviderApiKey(p, env, tid));
  const geminiRunner = deps.geminiRunner ?? defaultGeminiRunner;
  const chain = options.chain ?? AI_FAILOVER_CHAIN;
  const timeoutMs = options.timeoutMs ?? 25_000;

  const traces: ProviderAttemptTrace[] = [];

  for (const provider of chain) {
    const t0 = performance.now();
    let cfg: { model: string; endpoint: string };
    try {
      cfg = getProviderConfig(provider, env);
    } catch (cfgErr) {
      const trace: ProviderAttemptTrace = {
        provider,
        model: 'invalid_config',
        task: options.task,
        status: 'failed',
        latencyMs: Math.round(performance.now() - t0),
        errorReason: sanitizeErrorReason(cfgErr),
        atUtc: new Date().toISOString(),
      };
      traces.push(trace);
      recordDiagnostic(trace);
      continue;
    }

    const apiKey = resolveKey(provider, options.tenantId);
    if (!apiKey) {
      const trace: ProviderAttemptTrace = {
        provider,
        model: cfg.model,
        task: options.task,
        status: 'skipped_no_key',
        latencyMs: 0,
        errorReason: `No API key configured in env or encrypted vault for ${provider}.`,
        atUtc: new Date().toISOString(),
      };
      traces.push(trace);
      continue;
    }

    const allModels = getProviderCandidateModels(provider, env);
    const modelsToTry = allModels.filter((m) => !isModelCoolingDown(provider, m));
    if (modelsToTry.length === 0) {
      const trace: ProviderAttemptTrace = {
        provider, model: allModels[0] ?? cfg.model, task: options.task, status: 'failed',
        latencyMs: 0, errorReason: `All candidate models cooling down for ${provider}.`, atUtc: new Date().toISOString(),
      };
      traces.push(trace); recordDiagnostic(trace); continue;
    }
    let lastProviderTrace: ProviderAttemptTrace | null = null;
    for (const model of modelsToTry) {
      const mt0 = performance.now();
      try {
        if (provider === 'gemini') {
          const res = await geminiRunner({
            apiKey, model, input: options.prompt, systemInstruction: options.systemInstruction,
            jsonSchema: options.task === 'json' ? options.jsonSchema : undefined,
            useGoogleSearch: Boolean(options.useGoogleSearch),
          });
          const trace: ProviderAttemptTrace = { provider, model, task: options.task, status: 'succeeded', latencyMs: Math.round(performance.now() - mt0), atUtc: new Date().toISOString() };
          traces.push(trace); recordDiagnostic(trace);
          return { text: res.outputText, providerUsed: provider, modelUsed: model, traces, citations: res.citations ?? [] };
        } else {
          const rawText = await callOpenAiCompatibleProvider({
            provider, apiKey, model, endpoint: cfg.endpoint, systemInstruction: options.systemInstruction,
            prompt: options.prompt, expectJson: options.task === 'json', jsonSchema: options.jsonSchema, timeoutMs, fetchImpl,
          });
          if (options.task === 'json') parseJsonWithFenceStrip<Record<string, unknown>>(rawText);
          const trace: ProviderAttemptTrace = { provider, model, task: options.task, status: 'succeeded', latencyMs: Math.round(performance.now() - mt0), atUtc: new Date().toISOString() };
          traces.push(trace); recordDiagnostic(trace);
          return { text: rawText, providerUsed: provider, modelUsed: model, traces, citations: [] };
        }
      } catch (err) {
        const httpStatus = err instanceof ProviderHttpError ? err.httpStatus : undefined;
        const reason = sanitizeErrorReason(err);
        const trace: ProviderAttemptTrace = { provider, model, task: options.task, status: 'failed', ...(httpStatus ? { httpStatus } : {}), latencyMs: Math.round(performance.now() - mt0), errorReason: reason, atUtc: new Date().toISOString() };
        lastProviderTrace = trace; recordDiagnostic(trace);
        console.warn(`[aiRouter] ${provider} (${model}) failed task=${options.task} status=${httpStatus ?? 'n/a'} reason=${reason}`);
        if (httpStatus === 401 || httpStatus === 403) { setModelCooldown(provider, model, 10); break; }
        if (httpStatus === 429 || /429|quota|rate limit|resource_exhausted/i.test(reason)) { setModelCooldown(provider, model, 15); continue; }
        if (httpStatus === 402 || httpStatus === 404 || /unavailable|not found|does not exist|credits|budget/i.test(reason)) { setModelCooldown(provider, model, 60); continue; }
      }
    }
    if (lastProviderTrace) traces.push(lastProviderTrace);
  }

  const failureDetails = traces
    .map((t) => `${t.provider}(${t.status}): ${t.errorReason ?? 'error'}`)
    .join(' | ');
  throw new Error(`All AI providers in failover chain failed or lacked keys [${failureDetails}].`);
}



// --- aiFailover bridge (activates aiFailover.ts as-is) ---
import { createRouterFromEnv as __createFailoverRouter, AllProvidersExhaustedError as __AllProvidersExhaustedError } from './aiFailover.ts';

let __failoverRouter: ReturnType<typeof __createFailoverRouter> | null = null;
let __failoverKey = '';

export function getFailoverRouter(env: NodeJS.ProcessEnv = process.env) {
  const key = JSON.stringify([env.GEMINI_API_KEY, env.GROQ_API_KEY, env.OPENROUTER_API_KEY, env.AGNESAI_API_KEY]);
  if (!__failoverRouter || __failoverKey !== key) {
    __failoverRouter = __createFailoverRouter(env, {
      log: (level, msg) => {
        const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info;
        fn(`[aiRouter:failover] ${msg}`);
      },
    });
    __failoverKey = key;
  }
  return __failoverRouter;
}

export async function runFailoverCompletion(params: any): Promise<AiCompletionResult> {
  const baseEnv: NodeJS.ProcessEnv = params?.env ?? process.env;
  const tenantId = params?.tenantId;
  const envWithKeys: NodeJS.ProcessEnv = {
    ...baseEnv,
    GEMINI_API_KEY: resolveProviderApiKey('gemini', baseEnv, tenantId) ?? baseEnv.GEMINI_API_KEY,
    GROQ_API_KEY: resolveProviderApiKey('groq', baseEnv, tenantId) ?? baseEnv.GROQ_API_KEY,
    OPENROUTER_API_KEY: resolveProviderApiKey('openrouter', baseEnv, tenantId) ?? baseEnv.OPENROUTER_API_KEY,
    AGNESAI_API_KEY: resolveProviderApiKey('agnes', baseEnv, tenantId) ?? baseEnv.AGNESAI_API_KEY,
  };
  const router = getFailoverRouter(envWithKeys);
  const prompt = params?.prompt ?? params?.text ?? params?.input ?? '';
  const system = params?.systemInstruction ?? params?.system ?? params?.systemPrompt;
  const useGoogleSearch = !!(params?.useGoogleSearch ?? params?.groundedSearch ?? params?.googleSearch);
  const json = !!(params?.json ?? params?.jsonMode ?? params?.wantJson);
  const task = useGoogleSearch ? 'grounded_search' : json ? 'json' : 'text';

  try {
    const res = await router.generate({
      task,
      system,
      prompt,
      json,
      maxTokens: params?.maxTokens,
      temperature: params?.temperature,
      signal: params?.signal,
    });

    const traces: ProviderAttemptTrace[] = res.attempts.map((a) => ({
      provider: a.provider as AiProviderId,
      model: a.model,
      outcome: a.outcome,
      reason: a.reason,
      durationMs: a.ms ?? 0,
    } as unknown as ProviderAttemptTrace));

    return {
      text: res.text,
      providerUsed: res.provider as AiProviderId,
      modelUsed: res.model,
      traces,
      citations: [],
    };
  } catch (e) {
    if (e instanceof __AllProvidersExhaustedError) {
      throw new Error(`All AI providers unavailable — retry in ${Math.ceil(e.retryAfterMs / 1000)}s. ${e.message}`);
    }
    throw e;
  }
}
// --- end aiFailover bridge ---
