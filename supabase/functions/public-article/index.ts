import { createClient } from "npm:@supabase/supabase-js@2";

const SITE_ORIGIN = "https://banglar-voice-studio.vercel.app";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Vary": "Origin",
};
function respond(body: unknown, status = 200, cache = "public, max-age=30, s-maxage=60, stale-while-revalidate=300") {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache } });
}
Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== "GET") return respond({ error: "method_not_allowed" }, 405, "no-store");
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("ANON_KEY") ?? "";
  if (!supabaseUrl || !anonKey) return respond({ error: "public_article_not_configured" }, 503, "no-store");
  const slug = new URL(request.url).searchParams.get("slug")?.trim();
  if (!slug || slug.length > 180) return respond({ error: "invalid_slug" }, 400, "no-store");
  const supabase = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await supabase.from("articles")
    .select("id,tenant_id,slug,title_bn,title_en,excerpt_bn,content_bn,content_en,category,category_key,thumbnail_url,featured_image,published_at,created_at,source_name,source_url,image_credit,image_alt_bn,image_is_representational,is_fallback,canonical_url,origin,is_premium")
    .eq("tenant_id", "banglarvoice-main")
    .eq("status", "published")
    .eq("is_premium", false)
    .eq("slug", slug)
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[public-article] lookup failed", { code: error.code, message: error.message });
    return respond({ error: "public_article_unavailable" }, 503, "no-store");
  }
  if (!data) return respond({ error: "not_found" }, 404, "public, max-age=15, s-maxage=30");
  return respond({ article: {
    id: data.id, slug: data.slug, headline: data.title_bn, headlineBn: data.title_bn,
    title_en: data.title_en, deck: data.excerpt_bn ?? "", summaryBn: data.excerpt_bn ?? "",
    bodyBn: data.content_bn ?? "", bodyParagraphs: (data.content_bn ?? "").split(/\\n{2,}|\\n/).map((part) => part.trim()).filter(Boolean), content_en: data.content_en, category: data.category,
    imageUrl: data.featured_image ?? data.thumbnail_url ?? "", imageAlt: data.image_alt_bn ?? data.title_bn,
    photoCredit: data.image_credit ?? null, publishedAt: data.published_at ?? data.created_at,
    sourceName: data.source_name ?? null, sourceUrl: data.source_url ?? null,
    imageIsRepresentational: data.image_is_representational ?? false, isFallback: data.is_fallback ?? false,
    canonicalUrl: `${SITE_ORIGIN}/news/${encodeURIComponent(data.slug ?? data.id)}`, origin: data.origin ?? null,
  } });
});
