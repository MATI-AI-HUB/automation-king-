import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PROVIDER_ORDER = ["gemini", "groq", "openrouter", "meta", "ollama"] as const;
type Provider = (typeof PROVIDER_ORDER)[number];
type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
type KeyRow = {
  api_vault_id: string;
  provider: Provider;
  account_label: string;
  priority: number;
  model: string | null;
  base_url: string | null;
  is_enabled: boolean;
  state: string;
  failure_count: number;
  cooldown_until: string | null;
  key_encrypted: string | null;
};
type Policy = { max_tokens: number; max_prompt_chars: number; daily_request_limit: number | null };
type ProviderResult = { status: number; text: string; outputChars: number; retryCount: number };

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const requestId = () => crypto.randomUUID();
const isDue = (row: KeyRow) => !row.cooldown_until || new Date(row.cooldown_until).getTime() <= Date.now();
const clampInt = (v: unknown, fb: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : fb;
};
const classifyStatus = (s: number) =>
  s === 401 ? "provider_invalid_key"
    : s === 403 ? "provider_forbidden"
    : s === 402 ? "provider_credit_or_budget"
    : s === 404 ? "provider_model_or_url_not_found"
    : s === 429 ? "provider_rate_limited"
    : s >= 500 ? "provider_5xx"
    : `provider_http_${s}`;
const transient = (c: string, s: number) =>
  s === 408 || s === 429 || s >= 500 || ["provider_timeout", "provider_empty_response", "provider_invalid_json"].includes(c);
const safeTask = (v: unknown) => (typeof v === "string" && /^[a-z][a-z0-9_-]{1,40}$/.test(v) ? v : "default");

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aa = enc.encode(a), bb = enc.encode(b);
  if (aa.length !== bb.length || aa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}
function isServiceRole(req: Request): boolean {
  if (!SERVICE_ROLE) return false;
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return constantTimeEqual(token, SERVICE_ROLE.trim());
}
function defaultBaseUrlFor(p: Provider): string {
  if (p === "gemini") return "https://generativelanguage.googleapis.com/v1beta";
  if (p === "groq") return "https://api.groq.com/openai/v1";
  if (p === "meta") return "https://api.llama.com/compat/v1";
  return "https://openrouter.ai/api/v1";
}
function defaultModelFor(p: Provider): string {
  if (p === "gemini") return Deno.env.get("GEMINI_MODEL")?.trim() || "gemini-2.5-flash";
  if (p === "groq") return Deno.env.get("GROQ_MODEL")?.trim() || "openai/gpt-oss-120b";
  if (p === "meta") return Deno.env.get("META_LLAMA_MODEL")?.trim() || "Llama-3.3-70B-Instruct";
  return Deno.env.get("OPENROUTER_MODEL")?.trim() || "google/gemma-4-31b-it:free";
}
async function decrypt(secretId: string): Promise<string | null> {
  const { data, error } = await admin.rpc("decrypt_vault_secret", { p_secret_id: secretId });
  return error || typeof data !== "string" || !data ? null : data;
}
async function loadPolicy(task: string): Promise<Policy> {
  const { data } = await admin.from("ai_gateway_policies").select("max_tokens,max_prompt_chars,daily_request_limit").eq("task", task).maybeSingle();
  return data ?? { max_tokens: 1000, max_prompt_chars: 16000, daily_request_limit: 5000 };
}
async function loadKeys(): Promise<KeyRow[]> {
  const { data, error } = await admin
    .from("ai_gateway_key_state")
    .select("api_vault_id,provider,account_label,priority,model,base_url,is_enabled,state,failure_count,cooldown_until,api_vault!inner(key_encrypted,is_active)")
    .eq("is_enabled", true).in("state", ["healthy", "degraded"]).eq("api_vault.is_active", true).in("provider", [...PROVIDER_ORDER]).order("priority", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as unknown[]).map((v) => {
    const r = v as KeyRow & { api_vault: { key_encrypted: string | null } };
    return { ...r, key_encrypted: r.api_vault?.key_encrypted ?? null };
  }).filter((r) => r.key_encrypted && isDue(r));
}
async function markFailure(row: KeyRow, code: string): Promise<void> {
  const quarantine = code === "provider_invalid_key";
  const mins = quarantine ? 1440
    : code === "provider_credit_or_budget" || code === "provider_forbidden" ? 60
    : code === "provider_model_or_url_not_found" ? 30
    : code === "provider_rate_limited" ? 2
    : row.failure_count + 1 >= 3 ? 3 : 0;
  await admin.from("ai_gateway_key_state").update({
    state: quarantine ? "quarantined" : "degraded",
    failure_count: row.failure_count + 1,
    cooldown_until: mins > 0 ? new Date(Date.now() + mins * 60_000).toISOString() : null,
    last_failure_code: code,
    updated_at: new Date().toISOString(),
  }).eq("api_vault_id", row.api_vault_id);
}
async function markSuccess(row: KeyRow): Promise<void> {
  await admin.from("ai_gateway_key_state").update({
    state: "healthy",
    failure_count: 0,
    cooldown_until: null,
    last_failure_code: null,
    last_success_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("api_vault_id", row.api_vault_id);
}
async function audit(input: Record<string, unknown>): Promise<void> {
  await admin.from("ai_gateway_usage_events").insert(input);
}
function validateJson(text: string, schema: unknown): void {
  if (!schema) return;
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("provider_invalid_json"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("provider_schema_invalid");
  if (schema && typeof schema === "object" && Array.isArray((schema as { required?: unknown }).required)) {
    for (const f of (schema as { required: unknown[] }).required) {
      if (typeof f === "string" && !(f in (value as Record<string, unknown>))) throw new Error("provider_schema_invalid");
    }
  }
}
async function callProvider(row: KeyRow, key: string, model: string, messages: ChatMessage[], temperature: number, maxTokens: number, jsonMode: boolean, schema: unknown, maxRetries = 1): Promise<ProviderResult> {
  let lastError: Error & { status?: number } = Object.assign(new Error("provider_error"), { status: 0 });
  let effectiveJsonMode = jsonMode;
  let jsonFallbackUsed = false;
  for (let retryCount = 0; retryCount <= maxRetries; retryCount++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), row.provider === "meta" ? 14_000 : 9_000);
    try {
      let response: Response;
      const base = (row.base_url?.trim() || defaultBaseUrlFor(row.provider)).replace(/\/+$/, "");
      if (row.provider === "gemini") {
        const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
        const contents = messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
        const body = { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents, generationConfig: { temperature, maxOutputTokens: maxTokens, ...(effectiveJsonMode ? { responseMimeType: "application/json" } : {}) } };
        response = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          signal: controller.signal,
          body: JSON.stringify(body),
        });
      } else {
        const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${key}` };
        if (row.provider === "openrouter") {
          headers["HTTP-Referer"] = "https://banglar-voice-studio.vercel.app";
          headers["X-Title"] = "Banglar Voice AI Gateway";
        }
        const endpoint = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
        const isGptOss = row.provider === "groq" && model.startsWith("openai/gpt-oss");
        response = await fetch(endpoint, {
          method: "POST", headers, signal: controller.signal,
          body: JSON.stringify({
            model,
            messages,
            temperature,
            max_tokens: maxTokens,
            ...(isGptOss ? { reasoning_effort: "low" } : {}),
            ...(effectiveJsonMode ? { response_format: { type: "json_object" } } : {}),
          }),
        });
      }
      const body = await response.text();
      if (!response.ok) {
        console.error("provider_http_error", row.provider, model, response.status, body.slice(0, 200));
        // Some models reject strict json_object mode with HTTP 400; retry once immediately without it
        if (response.status === 400 && effectiveJsonMode && !jsonFallbackUsed) {
          effectiveJsonMode = false;
          jsonFallbackUsed = true;
          retryCount -= 1;
          continue;
        }
        throw Object.assign(new Error(classifyStatus(response.status)), { status: response.status });
      }
      let parsed: Record<string, unknown>;
      try { parsed = JSON.parse(body); } catch { throw Object.assign(new Error("provider_invalid_json"), { status: response.status }); }
      const text = row.provider === "gemini"
        ? (((parsed.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined)?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join(" ")).trim()
        : String(((parsed.choices as Array<{ message?: { content?: string } }> | undefined)?.[0]?.message?.content ?? "")).trim();
      if (!text) throw Object.assign(new Error("provider_empty_response"), { status: response.status });
      validateJson(text, schema);
      return { status: response.status, text, outputChars: text.length, retryCount };
    } catch (error) {
      const code = (error as { name?: string })?.name === "AbortError" ? "provider_timeout" : error instanceof Error ? error.message : "provider_error";
      lastError = Object.assign(new Error(code), { status: typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : 0 });
      if (retryCount >= maxRetries || code === "provider_timeout" || !transient(code, lastError.status ?? 0)) throw Object.assign(lastError, { retryCount });
    } finally { clearTimeout(timer); }
  }
  throw Object.assign(lastError, { retryCount: maxRetries });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const id = requestId();
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed", request_id: id }, 405);
  if (!isServiceRole(req)) return json({ ok: false, error: "service_role_required", request_id: id }, 403);
  const started = Date.now();
  try {
    const body = (await req.json()) as { task?: unknown; messages?: unknown; model?: unknown; temperature?: unknown; max_tokens?: unknown; tenant_id?: unknown; metadata?: unknown };
    const task = safeTask(body.task);
    const policy = await loadPolicy(task);
    const messages = Array.isArray(body.messages)
      ? body.messages.filter((m): m is ChatMessage => !!m && typeof m === "object" && ["system", "user", "assistant"].includes((m as ChatMessage).role) && typeof (m as ChatMessage).content === "string").map((m) => ({ ...m, content: m.content.slice(0, policy.max_prompt_chars) }))
      : [];
    if (!messages.length) return json({ ok: false, error: "messages_required", request_id: id }, 400);
    const maxTokens = clampInt(body.max_tokens, policy.max_tokens, 64, policy.max_tokens);
    const temperature = Math.max(0, Math.min(1, Number(body.temperature ?? 0.2)));
    const requestedModel = typeof body.model === "string" && body.model.length < 160 ? body.model : "";
    const metadata = typeof body.metadata === "object" && body.metadata ? (body.metadata as Record<string, unknown>) : {};
    const jsonMode = metadata.json_mode === true;
    const schema = metadata.json_schema;
    // Honor explicit DB priority first, using PROVIDER_ORDER only as tie-breaker
    const keys = (await loadKeys()).sort((a, b) => a.priority - b.priority || PROVIDER_ORDER.indexOf(a.provider) - PROVIDER_ORDER.indexOf(b.provider));
    if (!keys.length) return json({ ok: false, error: "no_healthy_provider", request_id: id }, 503);
    const inputChars = messages.reduce((sum, m) => sum + m.content.length, 0);
    let finalError = "all_providers_failed", totalRetryCount = 0;
    const maxRetriesPerKey = keys.length > 1 ? 0 : 1; // Fast failover when multiple healthy providers exist
    for (const row of keys) {
      const key = await decrypt(row.key_encrypted!);
      if (!key) { finalError = "vault_decrypt_failed"; await markFailure(row, finalError); continue; }
      const model = requestedModel || row.model || defaultModelFor(row.provider);
      try {
        const result = await callProvider(row, key, model, messages, temperature, maxTokens, jsonMode, schema, maxRetriesPerKey);
        totalRetryCount += result.retryCount;
        await markSuccess(row);
        await audit({ request_id: id, task, provider: row.provider, api_vault_id: row.api_vault_id, account_label: row.account_label, model, status_code: result.status, outcome: "success", latency_ms: Date.now() - started, input_chars: inputChars, output_chars: result.outputChars, retry_count: result.retryCount, final_error_code: null, tenant_id: typeof body.tenant_id === "string" ? body.tenant_id : null, metadata });
        return json({ ok: true, request_id: id, provider: row.provider, model, retry_count: totalRetryCount, answer: result.text });
      } catch (error) {
        const code = error instanceof Error ? error.message : "provider_error";
        finalError = code;
        const status = typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : 0;
        const retryCount = typeof (error as { retryCount?: unknown }).retryCount === "number" ? (error as { retryCount: number }).retryCount : 0;
        totalRetryCount += retryCount;
        await markFailure(row, code);
        await audit({ request_id: id, task, provider: row.provider, api_vault_id: row.api_vault_id, account_label: row.account_label, model, status_code: status, outcome: status === 0 && code === "provider_timeout" ? "timeout" : "provider_error", latency_ms: Date.now() - started, input_chars: inputChars, output_chars: 0, error_code: code, retry_count: retryCount, final_error_code: null, tenant_id: typeof body.tenant_id === "string" ? body.tenant_id : null, metadata: {} });
      }
    }
    await audit({ request_id: id, task, provider: "gateway", api_vault_id: null, account_label: null, model: null, status_code: 503, outcome: "provider_error", latency_ms: Date.now() - started, input_chars: inputChars, output_chars: 0, error_code: "ai_gateway_unavailable", retry_count: totalRetryCount, final_error_code: finalError, tenant_id: typeof body.tenant_id === "string" ? body.tenant_id : null, metadata: {} });
    return json({ ok: false, error: "ai_gateway_unavailable", final_error: finalError, retry_count: totalRetryCount, request_id: id }, 503);
  } catch (error) {
    console.error("ai-gateway", id, error instanceof Error ? error.message : String(error));
    return json({ ok: false, error: "gateway_internal_error", request_id: id }, 500);
  }
});
