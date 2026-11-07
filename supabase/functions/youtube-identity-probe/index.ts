import { createClient } from "npm:@supabase/supabase-js@2";

const PROJECT_URL = "https://fqqdpngmftoddffvdukn.supabase.co";
const UPLOAD_SCOPES = new Set([
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/youtubepartner",
]);

function admin() {
  const url = Deno.env.get("SUPABASE_URL") || PROJECT_URL;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!key) throw new Error("service_role_unavailable");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function vaultSecret(client: ReturnType<typeof admin>, name: string): Promise<string> {
  const { data: row, error } = await client.from("api_vault")
    .select("key_encrypted")
    .eq("service_name", name)
    .eq("environment", "prod")
    .eq("is_active", true)
    .maybeSingle();
  if (error || !row?.key_encrypted) throw new Error("vault_secret_missing:" + name);
  const { data, error: decryptError } = await client.rpc("decrypt_vault_secret", { p_secret_id: row.key_encrypted });
  if (decryptError || typeof data !== "string" || !data) throw new Error("vault_secret_unavailable:" + name);
  return data;
}

function constantTimeEqual(a: string, b: string): boolean {
  const aa = new TextEncoder().encode(a);
  const bb = new TextEncoder().encode(b);
  let diff = aa.length ^ bb.length;
  const n = Math.max(aa.length, bb.length);
  for (let i = 0; i < n; i++) diff |= (aa[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

async function authorized(req: Request, client: ReturnType<typeof admin>): Promise<boolean> {
  const expected = await vaultSecret(client, "NEWSROOM_INGEST_KEY");
  const supplied = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "") ||
    req.headers.get("x-cron-secret") || "";
  return constantTimeEqual(supplied, expected);
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "probe_failed";
  return message.replace(/(access_token|refresh_token|client_secret|authorization)[=: ]+[^&\s]+/gi, "$1=[REDACTED]").slice(0, 240);
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405, headers: { "content-type": "application/json" } });
  let client: ReturnType<typeof admin>;
  try {
    client = admin();
    if (!(await authorized(req, client))) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
    const [clientId, clientSecret, refreshToken, expectedChannel] = await Promise.all([
      vaultSecret(client, "OAUTH_CLIENT_ID"),
      vaultSecret(client, "OAUTH_CLIENT_SECRET"),
      vaultSecret(client, "YOUTUBE_REFRESH_TOKEN"),
      vaultSecret(client, "YOUTUBE_CHANNEL_ID"),
    ]);
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
      signal: AbortSignal.timeout(25000),
    });
    const tokenData = await tokenResponse.json().catch(() => ({})) as { access_token?: string; expires_in?: number; scope?: string; error?: string };
    if (!tokenResponse.ok || !tokenData.access_token) {
      return new Response(JSON.stringify({ ok: false, stage: "oauth_refresh", error: tokenData.error || "token_refresh_failed" }), { status: 502, headers: { "content-type": "application/json" } });
    }

    const channelResponse = await fetch("https://www.googleapis.com/youtube/v3/channels?part=id&mine=true", {
      headers: { authorization: "Bearer " + tokenData.access_token },
      signal: AbortSignal.timeout(25000),
    });
    const channelData = await channelResponse.json().catch(() => ({})) as { items?: Array<{ id?: string }>; error?: { errors?: Array<{ reason?: string }> } };
    if (!channelResponse.ok) {
      return new Response(JSON.stringify({ ok: false, stage: "channel_lookup", error: channelData.error?.errors?.[0]?.reason || "channel_lookup_failed" }), { status: 502, headers: { "content-type": "application/json" } });
    }
    const channelIds = (channelData.items || []).map((item) => item.id).filter((id): id is string => typeof id === "string");
    const actualChannel = channelIds.length === 1 ? channelIds[0] : null;

    let scopes = (tokenData.scope || "").split(/\s+/).filter(Boolean);
    if (!scopes.length) {
      const tokenInfoUrl = new URL("https://oauth2.googleapis.com/tokeninfo");
      tokenInfoUrl.searchParams.set("access_token", tokenData.access_token);
      const infoResponse = await fetch(tokenInfoUrl, { signal: AbortSignal.timeout(15000) });
      const info = await infoResponse.json().catch(() => ({})) as { scope?: string };
      if (infoResponse.ok && typeof info.scope === "string") scopes = info.scope.split(/\s+/).filter(Boolean);
    }
    const uploadScopes = scopes.filter((scope) => UPLOAD_SCOPES.has(scope));
    const identityMatch = actualChannel !== null && actualChannel === expectedChannel;
    const uploadScopeAuthorized = uploadScopes.length > 0;
    const body = {
      ok: identityMatch && uploadScopeAuthorized,
      identity_match: identityMatch,
      expected_channel_id: expectedChannel,
      actual_channel_id: actualChannel,
      upload_scope_authorized: uploadScopeAuthorized,
      granted_upload_scopes: uploadScopes,
      token_expires_in_seconds: tokenData.expires_in ?? null,
      checked_at: new Date().toISOString(),
      side_effects: "read_only_no_database_write_no_video_upload",
    };
    return new Response(JSON.stringify(body), { status: identityMatch && uploadScopeAuthorized ? 200 : 409, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch (error) {
    return new Response(JSON.stringify({ ok: false, error: safeError(error) }), { status: 500, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  }
});
