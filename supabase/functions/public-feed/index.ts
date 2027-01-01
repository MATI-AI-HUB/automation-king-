import { createClient } from "npm:@supabase/supabase-js@2";

const SITE_ORIGIN = "https://banglar-voice-studio.vercel.app";
const TENANT_ID = "banglarvoice-main";
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_OFFSET = 1000;
const CACHE_CONTROL = "public, max-age=30, s-maxage=60, stale-while-revalidate=300";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, if-none-match",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Vary": "Origin",
};
function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/feed+json; charset=utf-8", "Cache-Control": CACHE_CONTROL, ...extraHeaders } });
}
function intParam(value: string | null, fallback: number, min: number, max: number) {
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}
async function etagFor(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `"${hex}"`;
}
function paragraphs(value: unknown, fallback: string): string[] {
  if (Array.isArray(value)) {
    const parsed = value.map((part) => String(part ?? "").trim()).filter(Boolean);
    if (parsed.length) return parsed;
  }
  if (typeof value === "string" && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.map((part) => String(part ?? "").trim()).filter(Boolean);
        if (cleaned.length) return cleaned;
      }
    } catch {
      // Treat non-JSON strings as plain text.
    }
    const plain = value.split(/\n+/).map((part) => part.trim()).filter(Boolean);
    if (plain.length) return plain;
  }
  return fallback ? fallback.split(/\n+/).map((part) => part.trim()).filter(Boolean) : [];
}
Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { "Cache-Control": "no-store" });
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("ANON_KEY") ?? "";
  if (!supabaseUrl || !anonKey) return json({ error: "public_feed_not_configured" }, 503, { "Cache-Control": "no-store" });
  const url = new URL(request.url);
  const limit = intParam(url.searchParams.get("limit"), DEFAULT_LIMIT, 1, MAX_LIMIT);
  const offset = intParam(url.searchParams.get("offset"), 0, 0, MAX_OFFSET);
  const supabase = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  let rows: Array<Record<string, unknown>> = [];
  const primary = await supabase.from("articles")
    .select("id,slug,title_bn,excerpt_bn,deck_bn,content_bn,body_paragraphs_json,featured_image,thumbnail_url,image_alt_bn,image_credit,source_name,source_url,published_at,category,is_breaking,youtube_live_video_id,youtube_broadcast_status,is_live_now,vod_url")
    .eq("tenant_id", TENANT_ID).eq("status", "published").eq("is_premium", false)
    .order("published_at", { ascending: false, nullsFirst: false }).range(offset, offset + limit);
  if (primary.error) {
    // Graceful fallback while live/VOD migration is pending
    const fallback = await supabase.from("articles")
      .select("id,slug,title_bn,excerpt_bn,deck_bn,content_bn,body_paragraphs_json,featured_image,thumbnail_url,image_alt_bn,image_credit,source_name,source_url,published_at,category,is_breaking")
      .eq("tenant_id", TENANT_ID).eq("status", "published").eq("is_premium", false)
      .order("published_at", { ascending: false, nullsFirst: false }).range(offset, offset + limit);
    if (fallback.error) {
      console.error("[public-feed] database read failed", { code: fallback.error.code, message: fallback.error.message });
      return json({ error: "public_feed_unavailable" }, 503, { "Cache-Control": "no-store" });
    }
    rows = (fallback.data ?? []) as Array<Record<string, unknown>>;
  } else {
    rows = (primary.data ?? []) as Array<Record<string, unknown>>;
  }
  const items = rows.slice(0, limit).map((article) => {
    const slug = String(article.slug ?? article.id);
    const body = paragraphs(article.body_paragraphs_json, String(article.content_bn ?? ""));
    return {
      id: article.id, slug, url: `${SITE_ORIGIN}/news/${encodeURIComponent(slug)}`,
      title: article.title_bn, summary: article.excerpt_bn ?? article.deck_bn ?? body[0] ?? "",
      content_text: body.join("\n\n").replace(/data:[^;]+;base64,[A-Za-z0-9+/=]+/gi, "[base64 payload removed]").slice(0, 12000),
      image: article.featured_image ?? article.thumbnail_url ?? null, image_alt: article.image_alt_bn ?? article.title_bn,
      image_credit: article.image_credit ?? null, date_published: article.published_at,
      authors: article.source_name ? [{ name: article.source_name }] : [], tags: article.category ? [article.category] : [],
      is_breaking: article.is_breaking === true, source_url: article.source_url ?? null,
      youtube_live_video_id: article.youtube_live_video_id ?? null,
      youtube_broadcast_status: article.youtube_broadcast_status ?? null,
      is_live_now: article.is_live_now === true,
      vod_url: article.vod_url ?? null,
    };
  });
  const payload = { version: "https://jsonfeed.org/version/1.1", title: "বাংলার ভয়েস — সর্বশেষ সংবাদ",
    home_page_url: SITE_ORIGIN, feed_url: `${SITE_ORIGIN}/api/public/feed.json`, items,
    articles_uncapped: true,
    pagination: { limit, offset, count: items.length, has_more: rows.length > limit } };
  const body = JSON.stringify(payload);
  const etag = await etagFor(body);
  const headers = { ...corsHeaders, ETag: etag, "Cache-Control": CACHE_CONTROL };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(body, { status: 200, headers: { ...headers, "Content-Type": "application/feed+json; charset=utf-8" } });
});
