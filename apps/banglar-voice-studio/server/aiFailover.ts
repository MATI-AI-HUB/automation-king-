/**
 * aiFailover.ts — quota-aware multi-provider LLM router for Banglar Voice.
 *
 * WHAT IT FIXES (observed in production logs, 2026-12-20)
 *  - Retired / renamed models (Gemini 2.5-*, Groq llama-3.3-70b-versatile → HTTP 404)
 *    → models are DISCOVERED from each provider's live /models list and matched by
 *      pattern, so a retired id is replaced automatically instead of failing forever.
 *  - Free-tier quota (HTTP 429, Groq 8K tokens/minute, OpenRouter 50 req/day shared by
 *    every ":free" model) → per-model / per-quota-group cool-downs read from
 *    Retry-After, x-ratelimit-* headers and Gemini "retryDelay"; local RPM/TPM/RPD/TPD
 *    pre-flight budgets so we skip a model BEFORE burning a failed request.
 *  - Groq `json_validate_failed` (HTTP 400) → the model's `failed_generation` is repaired
 *    locally; otherwise one retry without response_format, then next model.
 *  - Retry storms (peak_hour_video retried every minute while every provider was down)
 *    → when everything is exhausted we throw AllProvidersExhaustedError with
 *      `retryAfterMs` so the scheduler can sleep until the first model recovers.
 *
 * FAIL-BACK ("auto reverse"): the chain is always walked from the preferred model first.
 * A cool-down simply expires, so traffic returns to the primary model by itself.
 *
 * Zero dependencies (global fetch/AbortController, Node >= 18). Secrets are only ever
 * sent in headers and are never logged.
 */

export type Task = 'text' | 'json' | 'grounded_search';
export type ProviderKind = 'openai' | 'gemini';

export interface Limits {
  /** Requests per minute. */ rpm?: number;
  /** Requests per day.     */ rpd?: number;
  /** Tokens per minute.    */ tpm?: number;
  /** Tokens per day.       */ tpd?: number;
}

export interface ModelSpec {
  /** Exact ids or RegExps matched against the provider's live model list (newest version wins). */
  prefer: Array<string | RegExp>;
  limits?: Limits;
  /** Models sharing a quota (e.g. every OpenRouter ":free" id) use the same counters. */
  quotaGroup?: string;
  /** Extra JSON body fields (e.g. { reasoning_effort: 'low' }). */
  extraBody?: Record<string, unknown>;
  /** Use string ids even when discovery does not list them. */
  literal?: boolean;
}

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey?: string;
  models: ModelSpec[];
  /** OpenAI-compatible only: send response_format json_object (default true). */
  supportsJsonMode?: boolean;
  /** Gemini only: can answer `grounded_search` with the google_search tool. */
  grounding?: boolean;
  /** OpenRouter: keep only free models when discovering. */
  freeOnly?: boolean;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
  /** UTC hour at which the daily quota resets (Gemini = Pacific midnight ≈ 8). Default 0. */
  dailyResetUtcHour?: number;
}

export interface RouterConfig {
  providers: ProviderConfig[];
  /** Fraction of a published limit we allow ourselves to use (default 0.9). */
  safety?: number;
  /** Model-list cache lifetime (default 6 h). */
  discoveryTtlMs?: number;
}

export interface GenerateRequest {
  task?: Task;
  system?: string;
  prompt: string;
  /** Expect a JSON value back; `result.json` is populated. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface Attempt {
  provider: string;
  model: string;
  outcome: 'ok' | 'skipped' | 'failed';
  reason: string;
  status?: number;
  ms?: number;
}

export interface GenerateResult {
  text: string;
  json?: unknown;
  provider: string;
  model: string;
  /** false when a grounded_search request was answered without live search. */
  grounded: boolean;
  attempts: Attempt[];
  tokens?: number;
}

export class AllProvidersExhaustedError extends Error {
  constructor(public attempts: Attempt[], public retryAfterMs: number) {
    super(
      `All AI providers unavailable (${attempts.length
        ? attempts.filter((a) => a.outcome !== 'ok').map((a) => `${a.provider}/${a.model}: ${a.reason}`).join(' | ')
        : 'no provider has a key and a usable model — check *_API_KEY env vars and model discovery'}); retry in ${Math.ceil(retryAfterMs / 1000)}s`,
    );
    this.name = 'AllProvidersExhaustedError';
  }
}

/* ------------------------------------------------------------------------------------ */
/* Pure helpers (exported for tests)                                                     */
/* ------------------------------------------------------------------------------------ */

/** "2m59.56s", "7.66s", "500ms", "32s", "1h2m", "12" (seconds) → milliseconds. */
export function parseDurationMs(v: unknown): number | undefined {
  if (v === null || v === undefined) return undefined;
  const s = String(v).trim();
  if (!s) return undefined;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s) * 1000);
  let total = 0;
  let matched = false;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*(ms|h|m|s)/g)) {
    matched = true;
    const n = parseFloat(m[1]);
    total += m[2] === 'ms' ? n : m[2] === 's' ? n * 1000 : m[2] === 'm' ? n * 60_000 : n * 3_600_000;
  }
  return matched ? Math.round(total) : undefined;
}

/** Pull the first JSON value out of model text (fences, prose, trailing commas tolerated). */
export function extractJson(text: string): unknown | undefined {
  if (!text) return undefined;
  const cleaned = text.replace(/^\uFEFF/, '').replace(/```(?:json)?/gi, '').trim();
  const tryParse = (s: string): unknown | undefined => {
    try { return JSON.parse(s); } catch { /* fallthrough */ }
    try { return JSON.parse(s.replace(/,\s*([}\]])/g, '$1')); } catch { return undefined; }
  };
  const direct = tryParse(cleaned);
  if (direct !== undefined) return direct;
  for (let i = 0; i < cleaned.length; i++) {
    const open = cleaned[i];
    if (open !== '{' && open !== '[') continue;
    const close = open === '{' ? '}' : ']';
    let depth = 0, inStr = false, esc = false;
    for (let j = i; j < cleaned.length; j++) {
      const c = cleaned[j];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === open) depth++;
      else if (c === close && --depth === 0) {
        const parsed = tryParse(cleaned.slice(i, j + 1));
        if (parsed !== undefined) return parsed;
        break;
      }
    }
  }
  return undefined;
}

/** Rough token estimate; Bengali/other non-ASCII scripts cost far more tokens per char. */
export function estimateTokens(text: string): number {
  let ascii = 0, other = 0;
  for (const ch of text) (ch.charCodeAt(0) < 128 ? ascii++ : other++);
  return Math.ceil(ascii / 4 + other / 1.3);
}

/** Natural, descending: "gemini-3.5-flash" sorts before "gemini-2.5-flash". */
export function naturalDesc(a: string, b: string): number {
  const ta = a.match(/\d+|\D+/g) ?? [], tb = b.match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
    const x = ta[i], y = tb[i];
    if (x === undefined) return 1;
    if (y === undefined) return -1;
    if (/^\d/.test(x) && /^\d/.test(y)) { const d = parseInt(y, 10) - parseInt(x, 10); if (d) return d; }
    else if (x !== y) return x < y ? 1 : -1;
  }
  return 0;
}

class ProviderHttpError extends Error {
  constructor(public status: number, public body: string, public headers: Record<string, string>) {
    super(`HTTP ${status}: ${body.slice(0, 200)}`);
  }
}
class ProviderSoftError extends Error {
  constructor(public kind: 'empty' | 'blocked' | 'bad_json', msg: string) { super(msg); }
}

interface Outcome {
  kind: 'rate' | 'daily' | 'too_large' | 'credits' | 'auth' | 'model_gone' | 'server' | 'network' | 'bad_request' | 'empty' | 'blocked' | 'bad_json';
  cooldownMs: number;
  scope: 'model' | 'group' | 'provider' | 'none';
  retryAfterMs?: number;
}

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;

/* ------------------------------------------------------------------------------------ */
/* Router                                                                                */
/* ------------------------------------------------------------------------------------ */

interface ChainItem { p: ProviderConfig; model: string; spec: ModelSpec; group: string }
interface Usage { reqs: number[]; toks: Array<[number, number]>; day: string; dayReqs: number; dayToks: number }
interface Cool { until: number; reason: string }

export interface RouterDeps {
  fetch?: typeof fetch;
  now?: () => number;
  log?: (level: 'info' | 'warn' | 'error', msg: string) => void;
}

export class AiRouter {
  private cfg: Required<Pick<RouterConfig, 'safety' | 'discoveryTtlMs'>> & RouterConfig;
  private fetchFn: typeof fetch;
  private now: () => number;
  private log: NonNullable<RouterDeps['log']>;
  private cool = new Map<string, Cool>();
  private usage = new Map<string, Usage>();
  private fails = new Map<string, number>();
  private stats = new Map<string, { ok: number; fail: number; last?: string }>();
  private disc = new Map<string, { at: number; ids: string[] | null; error?: string }>();
  private lastRefresh = new Map<string, number>();

  constructor(cfg: RouterConfig, deps: RouterDeps = {}) {
    this.cfg = { safety: 0.9, discoveryTtlMs: 6 * 3_600_000, ...cfg };
    this.fetchFn = deps.fetch ?? ((...a) => fetch(...a));
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((l, m) => (l === 'info' ? console.info : l === 'warn' ? console.warn : console.error)(`[aiRouter] ${m}`));
  }

  /* ----------------------------- public API ----------------------------------------- */

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    if (!req.prompt || !req.prompt.trim()) throw new Error('aiRouter: empty prompt');
    const task: Task = req.task ?? (req.json ? 'json' : 'text');
    const wantJson = req.json ?? task === 'json';
    const est = estimateTokens((req.system ?? '') + req.prompt) + (req.maxTokens ?? 1024);
    const attempts: Attempt[] = [];

    await this.ensureDiscovery();
    for (let pass = 0; pass < 2; pass++) {
      let refreshed = false;
      for (const it of this.buildChain(task)) {
        if (req.signal?.aborted) throw new Error('aiRouter: aborted');
        const label = `${it.p.id}/${it.model}`;
        const blocked = this.blockedBy(it);
        if (blocked) { attempts.push({ provider: it.p.id, model: it.model, outcome: 'skipped', reason: `cooldown(${blocked.reason}) ${Math.ceil((blocked.until - this.now()) / 1000)}s` }); continue; }
        const pre = this.preflight(it, est);
        if (pre) { attempts.push({ provider: it.p.id, model: it.model, outcome: 'skipped', reason: pre }); continue; }

        const started = this.now();
        this.recordRequest(it, est);
        try {
          const out = await this.call(it, req, task, wantJson, est);
          this.fails.delete(label);
          this.stat(label, true);
          attempts.push({ provider: it.p.id, model: it.model, outcome: 'ok', reason: 'ok', ms: this.now() - started });
          return {
            text: out.text, json: out.json, provider: it.p.id, model: it.model, attempts, tokens: out.tokens,
            grounded: task === 'grounded_search' && !!it.p.grounding,
          };
        } catch (e) {
          const o = this.classify(e, it);
          const status = e instanceof ProviderHttpError ? e.status : undefined;
          this.applyOutcome(it, o, label);
          this.stat(label, false, `${o.kind}${status ? ` ${status}` : ''}: ${String((e as Error).message).slice(0, 160)}`);
          attempts.push({ provider: it.p.id, model: it.model, outcome: 'failed', reason: o.kind, status, ms: this.now() - started });
          this.log(o.kind === 'rate' || o.kind === 'daily' || o.kind === 'too_large' ? 'info' : 'warn',
            `${it.p.id} (${it.model}) failed task=${task} status=${status ?? 'n/a'} kind=${o.kind} cooldown=${Math.round(o.cooldownMs / 1000)}s reason=${String((e as Error).message).slice(0, 140)}`);
          if (o.kind === 'model_gone') refreshed = (await this.refresh(it.p, true)) || refreshed;
        }
      }
      if (!refreshed) break; // second pass only if a retired model was replaced via discovery
    }
    throw new AllProvidersExhaustedError(attempts, this.earliestRecoveryMs(task));
  }

  /** Force a model-list refresh (all providers or one). */
  async refreshModels(providerId?: string): Promise<void> {
    for (const p of this.cfg.providers) if (!providerId || p.id === providerId) await this.refresh(p, true);
  }

  /** Snapshot for an admin/governance endpoint. Contains no secrets. */
  status() {
    const now = this.now();
    return this.cfg.providers.map((p) => ({
      provider: p.id,
      configured: !!p.apiKey,
      discovery: this.disc.get(p.id) ? { at: this.disc.get(p.id)!.at, count: this.disc.get(p.id)!.ids?.length ?? null, error: this.disc.get(p.id)!.error } : null,
      models: this.resolved(p).map((m) => {
        const c = this.blockedBy({ ...m, p });
        const s = this.stats.get(`${p.id}/${m.model}`);
        const u = this.usage.get(m.group);
        return { model: m.model, state: c ? 'cooldown' : 'ready', cooldownSec: c ? Math.ceil((c.until - now) / 1000) : 0,
          reason: c?.reason, ok: s?.ok ?? 0, fail: s?.fail ?? 0, lastError: s?.last, dayRequests: u?.dayReqs ?? 0 };
      }),
    }));
  }

  /* ----------------------------- chain & budgets ------------------------------------ */

  private resolved(p: ProviderConfig): Array<{ model: string; spec: ModelSpec; group: string }> {
    const ids = this.disc.get(p.id)?.ids ?? null;
    const out: Array<{ model: string; spec: ModelSpec; group: string }> = [];
    const seen = new Set<string>();
    const push = (model: string, spec: ModelSpec) => {
      if (seen.has(model)) return;
      seen.add(model);
      out.push({ model, spec, group: spec.quotaGroup ?? `${p.id}:${model}` });
    };
    for (const spec of p.models) {
      for (const pref of spec.prefer) {
        if (typeof pref === 'string') { if (ids === null || ids.includes(pref) || spec.literal) push(pref, spec); }
        else if (ids) {
          const re = new RegExp(pref.source, pref.flags.replace('g', ''));
          const hit = ids.filter((id) => re.test(id)).sort(naturalDesc).find((id) => !seen.has(id));
          if (hit) push(hit, spec);
        }
      }
    }
    return out;
  }

  private buildChain(task: Task): ChainItem[] {
    const items: ChainItem[] = [];
    for (const p of this.cfg.providers) {
      if (!p.apiKey) continue;
      for (const m of this.resolved(p)) items.push({ p, ...m });
    }
    if (task !== 'grounded_search') return items;
    return [...items.filter((i) => i.p.grounding), ...items.filter((i) => !i.p.grounding)];
  }

  private blockedBy(it: ChainItem): Cool | undefined {
    const now = this.now();
    let worst: Cool | undefined;
    for (const k of [`m:${it.p.id}/${it.model}`, `g:${it.group}`, `p:${it.p.id}`]) {
      const c = this.cool.get(k);
      if (c && c.until > now && (!worst || c.until > worst.until)) worst = c;
    }
    return worst;
  }

  private usageFor(group: string): Usage {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    let u = this.usage.get(group);
    if (!u) { u = { reqs: [], toks: [], day, dayReqs: 0, dayToks: 0 }; this.usage.set(group, u); }
    if (u.day !== day) { u.day = day; u.dayReqs = 0; u.dayToks = 0; }
    const cutoff = this.now() - MIN_MS;
    u.reqs = u.reqs.filter((t) => t > cutoff);
    u.toks = u.toks.filter(([t]) => t > cutoff);
    return u;
  }

  /** Local budget check — skip a model before it can return 429/413. */
  private preflight(it: ChainItem, est: number): string | undefined {
    const l = it.spec.limits;
    if (!l) return undefined;
    const s = this.cfg.safety, u = this.usageFor(it.group);
    if (l.tpm && est > l.tpm * s) return `too_large(est ${est} > tpm ${l.tpm})`;
    if (l.rpm && u.reqs.length >= Math.floor(l.rpm * s)) return 'local_rpm';
    if (l.tpm && u.toks.reduce((a, [, n]) => a + n, 0) + est > l.tpm * s) return 'local_tpm';
    if (l.rpd && u.dayReqs >= Math.floor(l.rpd * s)) return 'local_rpd';
    if (l.tpd && u.dayToks + est > l.tpd * s) return 'local_tpd';
    return undefined;
  }

  private recordRequest(it: ChainItem, est: number) {
    const u = this.usageFor(it.group), t = this.now();
    u.reqs.push(t); u.toks.push([t, est]); u.dayReqs++; u.dayToks += est;
  }

  private earliestRecoveryMs(task: Task): number {
    const now = this.now();
    let best = Infinity;
    for (const it of this.buildChain(task)) {
      const c = this.blockedBy(it);
      if (c) best = Math.min(best, c.until - now);
    }
    return Number.isFinite(best) ? Math.max(1000, best) : 5 * MIN_MS;
  }

  /* ----------------------------- provider calls ------------------------------------- */

  private async call(it: ChainItem, req: GenerateRequest, task: Task, wantJson: boolean, est: number) {
    const system = [req.system, wantJson ? 'Return ONLY one valid JSON value. No markdown fences, no commentary.' : '']
      .filter(Boolean).join('\n');
    const run = (jsonMode: boolean) => it.p.kind === 'gemini'
      ? this.callGemini(it, req, system, task, wantJson)
      : this.callOpenAi(it, req, system, jsonMode);

    let out: { text: string; tokens?: number };
    try {
      out = await run(wantJson && it.p.supportsJsonMode !== false);
    } catch (e) {
      // Groq: HTTP 400 json_validate_failed. Salvage `failed_generation`, else retry without response_format.
      if (e instanceof ProviderHttpError && e.status === 400 && /json_validate_failed|Failed to (validate|generate) JSON/i.test(e.body) && wantJson) {
        let fg: string | undefined;
        try { fg = JSON.parse(e.body)?.error?.failed_generation; } catch { /* ignore */ }
        const salvaged = fg ? extractJson(fg) : undefined;
        if (salvaged !== undefined) return { text: JSON.stringify(salvaged), json: salvaged, tokens: undefined };
        out = await run(false);
      } else throw e;
    }
    if (!out.text.trim()) throw new ProviderSoftError('empty', 'empty completion');
    if (!wantJson) return { text: out.text, tokens: out.tokens ?? est };
    const json = extractJson(out.text);
    if (json === undefined) throw new ProviderSoftError('bad_json', 'response was not valid JSON');
    return { text: out.text, json, tokens: out.tokens ?? est };
  }

  private async http(p: ProviderConfig, url: string, init: { method: string; headers: Record<string, string>; body?: string }, outer?: AbortSignal) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new Error('timeout')), p.timeoutMs ?? 25_000);
    const onAbort = () => ctl.abort(outer?.reason);
    outer?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await this.fetchFn(url, { ...init, signal: ctl.signal });
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      const body = await res.text();
      if (!res.ok) throw new ProviderHttpError(res.status, body.slice(0, 4000), headers);
      return { body, headers };
    } finally { clearTimeout(timer); outer?.removeEventListener('abort', onAbort); }
  }

  private async callOpenAi(it: ChainItem, req: GenerateRequest, system: string, jsonMode: boolean) {
    const messages: Array<{ role: string; content: string }> = [];
    if (system) messages.push({ role: 'system', content: system });
    messages.push({ role: 'user', content: req.prompt });
    const body: Record<string, unknown> = {
      model: it.model, messages, max_tokens: req.maxTokens ?? 1024,
      temperature: Math.min(2, Math.max(0, req.temperature ?? 0.4)), ...(it.spec.extraBody ?? {}),
    };
    if (jsonMode) body.response_format = { type: 'json_object' };
    const { body: raw, headers } = await this.http(it.p, `${it.p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${it.p.apiKey}`, ...(it.p.extraHeaders ?? {}) },
      body: JSON.stringify(body),
    }, req.signal);
    this.learnFromHeaders(it, headers);
    const j = JSON.parse(raw);
    const text: string = j?.choices?.[0]?.message?.content ?? '';
    return { text: typeof text === 'string' ? text : '', tokens: j?.usage?.total_tokens as number | undefined };
  }

  private async callGemini(it: ChainItem, req: GenerateRequest, system: string, task: Task, wantJson: boolean) {
    const grounded = task === 'grounded_search';
    const body: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
      generationConfig: {
        temperature: Math.min(2, Math.max(0, req.temperature ?? 0.4)), maxOutputTokens: req.maxTokens ?? 1024,
        // Gemini rejects a JSON mime type combined with the google_search tool.
        ...(wantJson && !grounded ? { responseMimeType: 'application/json' } : {}),
      },
    };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    if (grounded && it.p.grounding) body.tools = [{ google_search: {} }];
    const { body: raw } = await this.http(it.p, `${it.p.baseUrl.replace(/\/$/, '')}/v1beta/models/${encodeURIComponent(it.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': it.p.apiKey ?? '', ...(it.p.extraHeaders ?? {}) },
      body: JSON.stringify(body),
    }, req.signal);
    const j = JSON.parse(raw);
    if (j?.promptFeedback?.blockReason) throw new ProviderSoftError('blocked', `blocked: ${j.promptFeedback.blockReason}`);
    const cand = j?.candidates?.[0];
    if (cand?.finishReason === 'SAFETY' || cand?.finishReason === 'PROHIBITED_CONTENT') throw new ProviderSoftError('blocked', `finish: ${cand.finishReason}`);
    const text = ((cand?.content?.parts ?? []) as Array<{ text?: string }>).map((x) => x.text ?? '').join('');
    return { text, tokens: j?.usageMetadata?.totalTokenCount as number | undefined };
  }

  /** Groq-style headers: cool down early when the bucket is empty. */
  private learnFromHeaders(it: ChainItem, h: Record<string, string>) {
    const remReq = h['x-ratelimit-remaining-requests'], remTok = h['x-ratelimit-remaining-tokens'];
    if (remReq !== undefined && Number(remReq) <= 0) this.setCool(`m:${it.p.id}/${it.model}`, parseDurationMs(h['x-ratelimit-reset-requests']) ?? MIN_MS, 'headers: rpd exhausted');
    else if (remTok !== undefined && Number(remTok) < 300) this.setCool(`m:${it.p.id}/${it.model}`, parseDurationMs(h['x-ratelimit-reset-tokens']) ?? 15_000, 'headers: tpm exhausted');
  }

  /* ----------------------------- error handling ------------------------------------- */

  private classify(e: unknown, it: ChainItem): Outcome {
    if (e instanceof ProviderSoftError) return { kind: e.kind, cooldownMs: 0, scope: 'none' };
    if (!(e instanceof ProviderHttpError)) {
      // timeouts, DNS, TLS, JSON parse of a 200 body …
      const n = (this.fails.get(`${it.p.id}/${it.model}`) ?? 0) + 1;
      this.fails.set(`${it.p.id}/${it.model}`, n);
      return { kind: 'network', cooldownMs: Math.min(30_000 * 2 ** (n - 1), 10 * MIN_MS), scope: 'model' };
    }
    const { status, body, headers } = e;
    const retry = this.retryAfterMs(headers, body);
    if (status === 429) {
      const daily = /per[- ]?day|requests per day|\bRPD\b|\bTPD\b|tokens per day|free-models-per-day|PerDay|daily/i.test(body);
      if (daily) return { kind: 'daily', cooldownMs: this.untilDailyReset(it.p, retry), scope: it.spec.quotaGroup ? 'group' : 'model', retryAfterMs: retry };
      return { kind: 'rate', cooldownMs: clamp(retry ?? MIN_MS, 1000, DAY_MS), scope: 'model', retryAfterMs: retry };
    }
    if (status === 413) return { kind: 'too_large', cooldownMs: 0, scope: 'none' };
    if (status === 402) return { kind: 'credits', cooldownMs: 60 * MIN_MS, scope: 'provider' };
    if (status === 401 || status === 403) return { kind: 'auth', cooldownMs: 30 * MIN_MS, scope: 'provider' };
    if (status === 404 || (status === 400 && /model/i.test(body) && /(does not exist|no longer available|not found|decommission|deprecated|not supported|unknown model|invalid model)/i.test(body)))
      return { kind: 'model_gone', cooldownMs: 6 * 60 * MIN_MS, scope: 'model' };
    if (status >= 500 || status === 408 || status === 409) {
      const n = (this.fails.get(`${it.p.id}/${it.model}`) ?? 0) + 1;
      this.fails.set(`${it.p.id}/${it.model}`, n);
      return { kind: 'server', cooldownMs: Math.min(30_000 * 2 ** (n - 1), 10 * MIN_MS), scope: 'model' };
    }
    return { kind: 'bad_request', cooldownMs: 2 * MIN_MS, scope: 'model' };
  }

  private applyOutcome(it: ChainItem, o: Outcome, label: string) {
    if (o.scope === 'none' || o.cooldownMs <= 0) return;
    const key = o.scope === 'provider' ? `p:${it.p.id}` : o.scope === 'group' ? `g:${it.group}` : `m:${label}`;
    this.setCool(key, o.cooldownMs, o.kind);
  }

  private setCool(key: string, ms: number, reason: string) {
    const until = this.now() + ms, cur = this.cool.get(key);
    if (!cur || cur.until < until) this.cool.set(key, { until, reason });
  }

  private retryAfterMs(h: Record<string, string>, body: string): number | undefined {
    const c: number[] = [];
    const ra = h['retry-after'];
    if (ra) { const d = parseDurationMs(ra) ?? (Number.isFinite(Date.parse(ra)) ? Date.parse(ra) - this.now() : undefined); if (d !== undefined) c.push(d); }
    for (const k of ['x-ratelimit-reset-requests', 'x-ratelimit-reset-tokens']) { const d = parseDurationMs(h[k]); if (d !== undefined) c.push(d); }
    const resetAt = Number(h['x-ratelimit-reset']); // OpenRouter: epoch ms
    if (Number.isFinite(resetAt) && resetAt > 1e12) c.push(resetAt - this.now());
    const m = body.match(/"retryDelay"\s*:\s*"([^"]+)"/);   // Gemini
    if (m) { const d = parseDurationMs(m[1]); if (d !== undefined) c.push(d); }
    const t = body.match(/try again in ([0-9hms.]+)/i);     // Groq message text
    if (t) { const d = parseDurationMs(t[1]); if (d !== undefined) c.push(d); }
    const best = c.filter((n) => n > 0);
    return best.length ? Math.max(...best) : undefined;
  }

  private untilDailyReset(p: ProviderConfig, retry?: number): number {
    if (retry !== undefined && retry > MIN_MS) return clamp(retry, MIN_MS, DAY_MS);
    const d = new Date(this.now());
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), p.dailyResetUtcHour ?? 0);
    return clamp((next > this.now() ? next : next + DAY_MS) - this.now(), 5 * MIN_MS, DAY_MS);
  }

  private stat(label: string, ok: boolean, last?: string) {
    const s = this.stats.get(label) ?? { ok: 0, fail: 0 };
    if (ok) s.ok++; else { s.fail++; s.last = last; }
    this.stats.set(label, s);
  }

  /* ----------------------------- model discovery ------------------------------------ */

  private async ensureDiscovery() {
    const stale = this.cfg.providers.filter((p) => p.apiKey && this.now() - (this.disc.get(p.id)?.at ?? 0) > this.cfg.discoveryTtlMs);
    await Promise.all(stale.map((p) => this.refresh(p, false)));
  }

  /** Returns true when the resolved model list changed. Throttled to once per 10 min unless the TTL expired. */
  private async refresh(p: ProviderConfig, force: boolean): Promise<boolean> {
    if (!p.apiKey) return false;
    const now = this.now();
    if (force && now - (this.lastRefresh.get(p.id) ?? 0) < 10 * MIN_MS) return false;
    this.lastRefresh.set(p.id, now);
    const before = JSON.stringify(this.resolved(p).map((m) => m.model));
    try {
      const ids = await this.listModels(p);
      this.disc.set(p.id, { at: now, ids });
    } catch (e) {
      const prev = this.disc.get(p.id);
      // keep the previous list if we have one; otherwise look again in ~2 min (not after the 6 h TTL)
      this.disc.set(p.id, { at: prev?.ids ? now : now - this.cfg.discoveryTtlMs + 2 * MIN_MS, ids: prev?.ids ?? null, error: String((e as Error).message).slice(0, 160) });
      this.log('warn', `${p.id} model discovery failed: ${String((e as Error).message).slice(0, 120)}`);
    }
    return before !== JSON.stringify(this.resolved(p).map((m) => m.model));
  }

  private async listModels(p: ProviderConfig): Promise<string[]> {
    const base = p.baseUrl.replace(/\/$/, '');
    const skip = /whisper|tts|guard|embed|image|video|orpheus|playai|moderation|rerank|live|native-audio|robotics|aqa|imagen|veo/i;
    if (p.kind === 'gemini') {
      const { body } = await this.http({ ...p, timeoutMs: 8000 }, `${base}/v1beta/models?pageSize=200`, { method: 'GET', headers: { 'x-goog-api-key': p.apiKey ?? '' } });
      const list = (JSON.parse(body).models ?? []) as Array<{ name: string; supportedGenerationMethods?: string[] }>;
      return list.filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => m.name.replace(/^models\//, '')).filter((id) => !skip.test(id));
    }
    const { body } = await this.http({ ...p, timeoutMs: 8000 }, `${base}/models`, { method: 'GET', headers: { authorization: `Bearer ${p.apiKey}`, ...(p.extraHeaders ?? {}) } });
    const list = (JSON.parse(body).data ?? []) as Array<{ id: string; pricing?: { prompt?: string; completion?: string } }>;
    return list
      .filter((m) => !p.freeOnly || m.id.endsWith(':free') || (m.pricing?.prompt === '0' && m.pricing?.completion === '0'))
      .map((m) => m.id).filter((id) => !skip.test(id));
  }
}

function clamp(n: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, n)); }

/* ------------------------------------------------------------------------------------ */
/* Default free-tier chain for Banglar Voice                                              */
/* Limits are the published free-plan values (Groq console docs, OpenRouter docs, Agnes   */
/* catalog) — they change; the router also learns real limits from 429s and headers.      */
/* ------------------------------------------------------------------------------------ */

export function createRouterFromEnv(env: Record<string, string | undefined>, deps?: RouterDeps): AiRouter {
  const site = env.PUBLICSITE_URL || env.APP_URL || 'https://banglar-voice-studio.vercel.app';
  return new AiRouter({
    providers: [
      {
        // Best Bangla quality + the only provider with live Google Search grounding.
        id: 'gemini', kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', apiKey: env.GEMINI_API_KEY,
        grounding: true, dailyResetUtcHour: 8,
        models: [
          { prefer: [/^gemini-[\d.]+-flash$/] },
          { prefer: [/^gemini-[\d.]+-flash-lite$/, 'gemini-3.5-flash-lite'] },
        ],
      },
      {
        // Fast; free plan = 30 RPM, ~1K RPD, 8K TPM, 200K TPD PER MODEL (org-wide). Keep prompts small.
        id: 'groq', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', apiKey: env.GROQ_API_KEY,
        models: [
          { prefer: [/^openai\/gpt-oss-120b$/, 'llama-3.3-70b-versatile'], limits: { rpm: 30, rpd: 1000, tpm: 8000, tpd: 200_000 }, extraBody: { reasoning_effort: 'low' } },
          { prefer: [/^qwen\/qwen3/, 'mixtral-8x7b-32768'], limits: { rpm: 30, rpd: 1000, tpm: 8000, tpd: 200_000 } },
          { prefer: [/^openai\/gpt-oss-20b$/], limits: { rpm: 30, rpd: 1000, tpm: 8000, tpd: 200_000 }, extraBody: { reasoning_effort: 'low' } },
          { prefer: [/^llama-3\.3-70b/], limits: { rpm: 30, rpd: 1000, tpm: 6000, tpd: 100_000 } },
          { prefer: [/^llama-3\.1-8b-instant$/, 'llama-3.1-8b-instant'], limits: { rpm: 30, rpd: 14_400, tpm: 6000, tpd: 500_000 } },
        ],
      },
      {
        // All ":free" ids share ONE quota: 20 RPM and 50 req/day (1,000/day after $10 lifetime credits).
        id: 'openrouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', apiKey: env.OPENROUTER_API_KEY, freeOnly: true,
        extraHeaders: { 'HTTP-Referer': site, 'X-Title': 'Banglar Voice' },
        models: [{
          prefer: [/gemma-[\d.]+-\d+b-it:free$/, /gpt-oss-120b:free$/, /llama-3\.3-70b-instruct:free$/, 'openrouter/free'],
          quotaGroup: 'openrouter-free', limits: { rpm: 20, rpd: 50 }, literal: true,
        }],
      },
      {
        // OpenAI-compatible; ~30 RPM per account (third-party listing; daily cap unpublished). Model names churn.
        id: 'agnes', kind: 'openai', baseUrl: 'https://apihub.agnes-ai.com/v1', apiKey: env.AGNESAI_API_KEY, supportsJsonMode: true,
        models: [{ prefer: [/^agnes-[\d.]+-flash$/, 'agnes-3.0-flash'], limits: { rpm: 30 } }],
      },
    ],
  }, deps);
}
