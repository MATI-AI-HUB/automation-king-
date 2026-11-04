import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
  "content-type": "application/json",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}

function safeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aa = encoder.encode(a);
  const bb = encoder.encode(b);
  if (aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });

  const expected = Deno.env.get("VIDEO_UPLOAD_TOKEN");
  const supplied = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!expected || !supplied || !safeEqual(supplied, expected)) {
    return reply(401, { error: "unauthorized" });
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return reply(503, { error: "server_not_configured" });

  try {
    const body = await req.json();
    const action = body.action;
    const jobId = String(body.job_id ?? "");
    const articleId = String(body.article_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(jobId) || !/^[0-9a-f-]{36}$/i.test(articleId)) {
      return reply(400, { error: "invalid_job_or_article_id" });
    }

    const supabase = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: job, error: jobError } = await supabase
      .from("video_generation_jobs")
      .select("id, article_id, status")
      .eq("id", jobId)
      .eq("article_id", articleId)
      .maybeSingle();
    if (jobError || !job) return reply(404, { error: "generation_job_not_found" });

    const { data: article, error: articleError } = await supabase
      .from("articles")
      .select("id, status, title_bn")
      .eq("id", articleId)
      .maybeSingle();
    if (articleError || !article || article.status !== "published") {
      return reply(403, { error: "article_not_publishable" });
    }

    if (action === "authorize") {
      const path = `${articleId}/${jobId}-${crypto.randomUUID()}.mp4`;
      const { data, error } = await supabase.storage.from("reels")
        .createSignedUploadUrl(path, { upsert: false });
      if (error || !data) return reply(502, { error: "signed_upload_creation_failed" });
      return reply(200, { bucket: "reels", path, token: data.token, signed_url: data.signedUrl });
    }

    if (action === "finalize") {
      const path = String(body.path ?? "");
      const expectedHash = String(body.sha256 ?? "").toLowerCase();
      const expectedSize = Number(body.size_bytes);
      if (!path.startsWith(`${articleId}/${jobId}-`) || !path.endsWith(".mp4") ||
          !/^[a-f0-9]{64}$/.test(expectedHash) ||
          !Number.isSafeInteger(expectedSize) || expectedSize < 1 || expectedSize > 104857600) {
        return reply(400, { error: "invalid_asset_metadata" });
      }

      const { data: file, error: downloadError } = await supabase.storage.from("reels").download(path);
      if (downloadError || !file) return reply(404, { error: "uploaded_object_not_found" });
      if (file.size !== expectedSize || file.size > 104857600) {
        return reply(409, { error: "uploaded_size_mismatch" });
      }
      const bytes = await file.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actualHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      if (actualHash !== expectedHash) return reply(409, { error: "sha256_mismatch" });

      const { data: asset, error: insertError } = await supabase
        .from("video_generation_assets")
        .insert({
          job_id: jobId,
          kind: "render",
          provider: "supabase_storage",
          external_id: path,
          url: path,
          license: "original_or_cleared",
          metadata: {
            bucket: "reels",
            path,
            sha256: actualHash,
            size_bytes: file.size,
            mime_type: "video/mp4",
            verified_at: new Date().toISOString(),
          },
        })
        .select("id, job_id, kind, provider, external_id, metadata")
        .single();
      if (insertError || !asset) return reply(500, { error: "asset_record_insert_failed" });
      const { error: updateError } = await supabase
        .from("video_generation_jobs")
        .update({ render_path: path, updated_at: new Date().toISOString() })
        .eq("id", jobId);
      if (updateError) return reply(500, { error: "job_asset_link_failed", asset_id: asset.id });
      return reply(200, { verified: true, asset_id: asset.id, bucket: "reels", path, size_bytes: file.size, sha256: actualHash });
    }

    return reply(400, { error: "unsupported_action" });
  } catch {
    return reply(400, { error: "invalid_request" });
  }
});
