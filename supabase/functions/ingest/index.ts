// Banglar Voice — Decoupled 14-Minute Article + Multi-Tier Visual + Bilingual Ingest Engine
// Runs purely inside Supabase Edge Functions via pg_cron (*/14 * * * *).
// Zero runtime dependency on banglar-voice-api.onrender.com (strictly decoupled from video worker).
// Visual cascade: (1) RSS/og:image -> (2) Wikimedia/Wikipedia -> (3) Pexels/Pixabay -> (4) NASA/Openverse.
// Stores title_bn/content_bn AND title_en/content_en for instant EN/BN toggle with zero loading errors.

import { createClient } from "npm:@supabase/supabase-js@2";
import { XMLParser } from "npm:fast-xml-parser@4";

const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").trim().replace(/\/+$/, "");
const SERVICE_ROLE = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
const INGEST_KEYS = [
  Deno.env.get("NEWSROOM_INGEST_KEY") ?? "",
  Deno.env.get("INGEST_TOKEN") ?? "",
  Deno.env.get("CRON_SECRET") ?? "",
]
  .map((k) => k.trim())
  .filter(Boolean);
const PEXELS_API_KEY = (Deno.env.get("PEXELS_API_KEY") ?? "").trim();
const PIXABAY_API_KEY = (Deno.env.get("PIXABAY_API_KEY") ?? "").trim();
const OPENVERSE_TOKEN = (Deno.env.get("OPENVERSE_ACCESS_TOKEN") ?? "").trim();

const MIN_WORDS = 300;
const MAX_WORDS = 500;
const MIN_IMAGE_BYTES = 8 * 1024;
const MAX_ITEMS_PER_SOURCE = 4;
const MAX_INSERTS_PER_RUN = 4;
const MAX_AI_CALLS_PER_RUN = 6;

const RSS_SOURCES = [
  { name: "প্রথম আলো", url: "https://www.prothomalo.com/feed", category: "national", lang: "bn" },
  { name: "বিডিনিউজ২৪", url: "https://bangla.bdnews24.com/rss.xml", category: "national", lang: "bn" },
  { name: "ঢাকা পোস্ট", url: "https://www.dhakapost.com/rss.xml", category: "national", lang: "bn" },
  { name: "BBC News World", url: "https://feeds.bbci.co.uk/news/world/rss.xml", category: "international", lang: "en" },
  { name: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml", category: "international", lang: "en" },
] as const;

const JUNK_IMAGE_RE =
  /(logo|icon|favicon|avatar|badge|banner-ad|sprite|placeholder|default-thumb|shutterstock|gettyimages|istockphoto|alamy|depositphotos|123rf|\.(?:svg|pdf|djvu|tif|tiff|ico)(?:\?|$))/i;

const CATEGORY_KEYWORDS: Record<string, string> = {
  national: "Bangladesh Dhaka skyline city news",
  politics: "parliament government conference diplomacy",
  economy: "finance banking market trade port",
  international: "world diplomacy summit united nations",
  tech: "technology microchip data center innovation",
  climate: "climate river flood renewable solar energy",
  health: "hospital medical research healthcare",
  sports: "cricket stadium athletics match",
};

type CandidateItem = {
  title: string;
  sourceUrl: string;
  summaryText: string;
  imageUrl: string | null;
  publishedAtUtc: string;
  sourceName: string;
  category: string;
  sourceLang: "bn" | "en";
};

type VerifiedImage = {
  url: string;
  source: string;
  credit: string;
  contentType: string;
  bytes: number;
};

type BilingualCopy = {
  titleBn: string;
  bodyBn: string;
  titleEn: string;
  bodyEn: string;
  keywords: string[];
};

type SourcePageData = {
  ogImageUrl: string | null;
  extractedText: string;
};

type AiStats = {
  calls: number;
  ok: number;
  failed: number;
  skipped_existing: number;
  last_status: number | null;
  last_provider: string | null;
  last_error: string | null;
  last_output_chars: number | null;
  last_word_count: number | null;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isAuthorized(req: Request): boolean {
  const authHeader = req.headers.get("authorization") ?? "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const candidates = [
    bearer,
    (req.headers.get("x-ingest-key") ?? "").trim(),
    (req.headers.get("x-cron-secret") ?? "").trim(),
  ].filter(Boolean);
  if (candidates.length === 0) return false;
  for (const presented of candidates) {
    if (SERVICE_ROLE && constantTimeEqual(presented, SERVICE_ROLE)) return true;
    for (const secret of INGEST_KEYS) {
      if (constantTimeEqual(presented, secret)) return true;
    }
  }
  return false;
}

export function isSafePublicHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host === "169.254.169.254" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function asText(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (value && typeof value === "object") {
    const rec = value as Record<string, unknown>;
    return String(rec["#text"] ?? rec["__cdata"] ?? "");
  }
  return "";
}

function stripBoilerplate(raw: string): string {
  return raw
    .replace(/<(script|style|noscript|aside|nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(
      /<(div|section|ul|ol|p)[^>]*class=["'][^"']*(related|recommended|read-?more|sidebar|newsletter|promo|most-read|trending)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(
      /(read\s+more|related\s+stories|recommended\s+for\s+you|আরও\s+পড়ুন|আরও\s+পড়ুন|সম্পর্কিত\s+খবর)\s*:[\s\S]*$/i,
      " ",
    )
    .replace(/^\s*সূত্র\s*:\s*.*https?:\/\/\S+.*$/gim, " ")
    .replace(/সূত্র\s*:\s*[^\n]*?https?:\/\/\S+/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/(?:^|\s)(?:Login\s+)?খুঁজুন\s+ই-পেপার\s+Eng\s+Login(?:\s+(?:জেলা|রাজনীতি|বাংলাদেশ|আন্তর্জাতিক|খেলা|বিনোদন|বাণিজ্য|চাকরি|মতামত|প্রযুক্তি|বিশ্ব|জীবনযাপন|অপরাধ))?/gi, " ")
    .replace(/\b(?:নিজস্ব\s+প্রতিবেদক|প্রতিনিধি|স্টাফ\s+করেসপন্ডেন্ট)(?:\s+[\u0980-\u09FF]{2,20}){0,3}\s+প্রকাশ\s*:\s*[^\n।]+/g, " ")
    .replace(/\bপ্রকাশ\s*:\s*[\d০-৯]{1,2}\s+[\u0980-\u09FF]+\s+[\d০-৯]{4},?\s*[\d০-৯]{1,2}\s*:\s*[\d০-৯]{2}(?:\s*আপডেট\s*:?\s*[^\n।]+)?/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function canonicalSourceUrl(raw: string): string {
  try {
    const url = new URL(raw.trim());
    url.hash = "";
    for (
      const k of [
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_term",
        "utm_content",
        "fbclid",
        "gclid",
        "traffic_source",
      ]
    ) {
      url.searchParams.delete(k);
    }
    return url.toString();
  } catch {
    return raw.trim();
  }
}

function extractRssImageUrl(raw: Record<string, unknown>): string | null {
  const mediaContent = raw["media:content"];
  const mediaThumb = raw["media:thumbnail"];
  const enclosure = raw["enclosure"];
  const candidates: unknown[] = [
    Array.isArray(mediaContent) ? mediaContent[0] : mediaContent,
    Array.isArray(mediaThumb) ? mediaThumb[0] : mediaThumb,
    Array.isArray(enclosure) ? enclosure[0] : enclosure,
  ];
  for (const c of candidates) {
    if (c && typeof c === "object") {
      const rec = c as Record<string, unknown>;
      const url = String(rec["@_url"] ?? "").trim();
      const mime = String(rec["@_type"] ?? "").toLowerCase();
      if (
        url &&
        isSafePublicHttpsUrl(url) &&
        !JUNK_IMAGE_RE.test(url) &&
        (!mime || mime.startsWith("image/"))
      ) {
        return url;
      }
    }
  }
  const html = asText(raw["content:encoded"]) || asText(raw.description);
  const match = html.match(/<img[^>]+src=["'](https:\/\/[^"']+)["']/i);
  if (match?.[1] && isSafePublicHttpsUrl(match[1]) && !JUNK_IMAGE_RE.test(match[1])) {
    return match[1];
  }
  return null;
}

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function enforceWordBounds(body: string): { ok: boolean; text: string; wordCount: number; reason?: string } {
  const cleaned = body.replace(/\s+/g, " ").trim();
  const initialCount = countWords(cleaned);
  if (initialCount < MIN_WORDS) {
    return {
      ok: false,
      text: cleaned,
      wordCount: initialCount,
      reason: `word_count_below_${MIN_WORDS} (${initialCount})`,
    };
  }
  if (initialCount <= MAX_WORDS) {
    return { ok: true, text: cleaned, wordCount: initialCount };
  }
  const sentences = cleaned.split(/(?<=[।.!?])\s+/);
  const kept: string[] = [];
  let total = 0;
  for (const sentence of sentences) {
    const wc = countWords(sentence);
    if (total + wc > MAX_WORDS) break;
    kept.push(sentence);
    total += wc;
  }
  const trimmed = kept.join(" ").trim();
  if (total >= MIN_WORDS) {
    return { ok: true, text: trimmed, wordCount: total };
  }
  const capped = cleaned.split(/\s+/).slice(0, MAX_WORDS).join(" ");
  return { ok: true, text: capped, wordCount: MAX_WORDS };
}

function formatBdtTimestamp(isoUtc: string): string {
  const dt = new Date(isoUtc);
  const valid = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(valid);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")} BDT`;
}

function extractFallbackKeywords(text: string, category: string): string[] {
  const stop = new Set([
    "the", "and", "for", "with", "that", "this", "from", "have", "will", "into",
    "over", "after", "says", "said", "more", "than", "their", "about", "what",
    "when", "where", "which", "would", "could", "should", "been", "being", "also",
    "news", "live", "update", "report", "today", "amid", "near", "some",
  ]);
  const tokens = text
    .replace(/[^A-Za-z0-9\s-]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 4 && !stop.has(t.toLowerCase()));
  const unique: string[] = [];
  for (const t of tokens) {
    if (!unique.some((u) => u.toLowerCase() === t.toLowerCase())) {
      unique.push(t);
    }
    if (unique.length >= 5) break;
  }
  if (unique.length < 2) {
    const catTerms = (CATEGORY_KEYWORDS[category] ?? CATEGORY_KEYWORDS.international).split(/\s+/);
    for (const ct of catTerms) {
      if (!unique.includes(ct)) unique.push(ct);
      if (unique.length >= 5) break;
    }
  }
  return unique;
}

function extractJsonObject(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  return cleaned.slice(start, end + 1);
}

async function fetchSourcePageData(sourceUrl: string): Promise<SourcePageData> {
  if (!isSafePublicHttpsUrl(sourceUrl)) return { ogImageUrl: null, extractedText: "" };
  try {
    const res = await fetch(sourceUrl, {
      headers: { "User-Agent": "BanglarVoiceIngest/2.2" },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { ogImageUrl: null, extractedText: "" };
    const html = await res.text();
    const imgMatch =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["'](https:\/\/[^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["'](https:\/\/[^"']+)["'][^>]+property=["']og:image["']/i) ||
      html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["'](https:\/\/[^"']+)["']/i);
    const ogImageUrl = imgMatch?.[1] ? imgMatch[1].trim() : null;

    const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
    const scope = articleMatch?.[1] ?? html;
    const paragraphs = [...scope.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => stripBoilerplate(m[1]))
      .filter((t) => t.length >= 45 && !/cookie|subscribe|sign up|copyright|all rights reserved/i.test(t));
    const extractedText = paragraphs.join(" ").slice(0, 4200);
    return { ogImageUrl, extractedText };
  } catch {
    return { ogImageUrl: null, extractedText: "" };
  }
}

async function generateBilingualCopyAndKeywords(
  item: CandidateItem,
  enrichedText: string,
  aiStats: AiStats,
): Promise<BilingualCopy> {
  const sourceBody = enrichedText.length > item.summaryText.length ? enrichedText : item.summaryText;
  const fallbackKeywords = extractFallbackKeywords(`${item.title} ${sourceBody}`, item.category);
  const fallback: BilingualCopy = {
    titleBn: item.title,
    bodyBn: sourceBody,
    titleEn: item.sourceLang === "en" ? item.title : "",
    bodyEn: item.sourceLang === "en" ? sourceBody : "",
    keywords: fallbackKeywords,
  };

  if (!SUPABASE_URL || !SERVICE_ROLE) {
    aiStats.failed += 1;
    aiStats.last_error = "missing_supabase_env";
    return fallback;
  }

  aiStats.calls += 1;
  try {
    const gatewayRes = await fetch(`${SUPABASE_URL}/functions/v1/ai-gateway`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SERVICE_ROLE}`,
      },
      body: JSON.stringify({
        task: "news_rewrite",
        metadata: { json_mode: true },
        messages: [
          {
            role: "system",
            content:
              "You are a senior bilingual BBC Bangla / Reuters news editor. Given ONE single verified source article, return ONLY a single valid JSON object with keys: " +
              '"title_bn" (crisp Bangla headline), ' +
              '"body_bn" (EXACTLY 4 substantial paragraphs totaling strictly 340-440 Bangla words — neutral factual news report grounded ONLY in the source text with background/context clearly attributed, NO nav/login text, NO trailing raw URLs), ' +
              '"title_en" (crisp English headline), ' +
              '"body_en" (concise 70-110 word English summary matching the exact Bangla facts), ' +
              'and "keywords" (array of 3-5 clean English visual search keywords for entities/locations/topics).',
          },
          {
            role: "user",
            content: JSON.stringify({
              source_name: item.sourceName,
              category: item.category,
              title: item.title,
              source_text: sourceBody.slice(0, 4000),
            }),
          },
        ],
        temperature: 0.25,
        max_tokens: 2950,
      }),
      signal: AbortSignal.timeout(26000),
    });
    aiStats.last_status = gatewayRes.status;
    if (!gatewayRes.ok) {
      const errText = (await gatewayRes.text().catch(() => "")).slice(0, 180);
      aiStats.failed += 1;
      aiStats.last_error = errText || `http_${gatewayRes.status}`;
      return fallback;
    }
    const json = (await gatewayRes.json()) as {
      provider?: string;
      answer?: string;
      text?: string;
      output?: string;
      error?: string;
      final_error?: string;
    };
    if (json.provider) aiStats.last_provider = json.provider;
    const rawAnswer = String(json.answer ?? json.text ?? json.output ?? "").trim();
    aiStats.last_output_chars = rawAnswer.length;
    const jsonStr = extractJsonObject(rawAnswer);
    if (!jsonStr) {
      aiStats.failed += 1;
      aiStats.last_error = json.final_error || json.error || "non_json_answer";
      return fallback;
    }
    const parsed = JSON.parse(jsonStr) as {
      title_bn?: unknown;
      body_bn?: unknown;
      title_en?: unknown;
      body_en?: unknown;
      keywords?: unknown;
    };
    const titleBn = typeof parsed.title_bn === "string" && parsed.title_bn.trim() ? parsed.title_bn.trim() : fallback.titleBn;
    const bodyBn = typeof parsed.body_bn === "string" && parsed.body_bn.trim() ? stripBoilerplate(parsed.body_bn) : fallback.bodyBn;
    const titleEn = typeof parsed.title_en === "string" && parsed.title_en.trim() ? parsed.title_en.trim() : fallback.titleEn;
    const bodyEn = typeof parsed.body_en === "string" && parsed.body_en.trim() ? stripBoilerplate(parsed.body_en) : fallback.bodyEn;
    const keywords = Array.isArray(parsed.keywords)
      ? parsed.keywords.map((k) => String(k || "").trim()).filter((k) => k.length >= 2).slice(0, 5)
      : fallbackKeywords;
    aiStats.ok += 1;
    aiStats.last_word_count = countWords(bodyBn);
    return {
      titleBn,
      bodyBn,
      titleEn,
      bodyEn,
      keywords: keywords.length > 0 ? keywords : fallbackKeywords,
    };
  } catch (err) {
    aiStats.failed += 1;
    aiStats.last_error = err instanceof Error ? err.message.slice(0, 140) : "gateway_exception";
    return fallback;
  }
}

async function verifyEditorialImage(
  url: string | null,
  source: string,
  credit: string,
): Promise<VerifiedImage | null> {
  if (!url || !isSafePublicHttpsUrl(url) || JUNK_IMAGE_RE.test(url)) return null;

  try {
    const head = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(5000),
    });
    const ct = (head.headers.get("content-type") ?? "").toLowerCase();
    const cl = Number.parseInt(head.headers.get("content-length") ?? "0", 10);
    if (
      head.ok &&
      /^image\/(jpeg|jpg|png|webp)/i.test(ct) &&
      cl >= MIN_IMAGE_BYTES
    ) {
      return { url, source, credit, contentType: ct, bytes: cl };
    }
  } catch {
    // Some CDNs block HEAD requests; verify with GET below
  }

  try {
    const get = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(7000),
    });
    if (!get.ok) return null;
    const ct = (get.headers.get("content-type") ?? "").toLowerCase();
    if (!/^image\/(jpeg|jpg|png|webp)/i.test(ct)) return null;
    const buf = await get.arrayBuffer();
    if (buf.byteLength < MIN_IMAGE_BYTES) return null;
    return { url, source, credit, contentType: ct, bytes: buf.byteLength };
  } catch {
    return null;
  }
}

async function resolveOgImage(ogImageUrl: string | null, sourceName: string): Promise<VerifiedImage | null> {
  if (!ogImageUrl) return null;
  return await verifyEditorialImage(ogImageUrl, "source_og_image", sourceName);
}

async function fetchWikimediaAndWikipedia(query: string): Promise<VerifiedImage | null> {
  // Wikipedia PageImages API
  try {
    const wpUrl =
      `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}` +
      `&gsrlimit=3&prop=pageimages&piprop=thumbnail&pithumbsize=1200&format=json&origin=*`;
    const res = await fetch(wpUrl, { signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const json = (await res.json()) as {
        query?: { pages?: Record<string, { title?: string; thumbnail?: { source?: string; width?: number } }> };
      };
      const pages = Object.values(json.query?.pages ?? {});
      for (const p of pages) {
        const src = p.thumbnail?.source;
        const w = p.thumbnail?.width ?? 0;
        if (src && w >= 600) {
          const ok = await verifyEditorialImage(src, "wikipedia_pageimages", `Wikipedia · ${p.title ?? "Archive"}`);
          if (ok) return ok;
        }
      }
    }
  } catch {
    // Continue to Wikimedia Commons
  }

  // Wikimedia Commons API
  try {
    const wmUrl =
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(`${query} filetype:bitmap`)}` +
      `&gsrlimit=5&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1280&format=json&origin=*`;
    const res = await fetch(wmUrl, { signal: AbortSignal.timeout(6000) });
    if (res.ok) {
      const json = (await res.json()) as {
        query?: {
          pages?: Record<string, {
            title?: string;
            imageinfo?: Array<{ url?: string; thumburl?: string; width?: number; height?: number; mime?: string }>;
          }>;
        };
      };
      for (const p of Object.values(json.query?.pages ?? {})) {
        const info = p.imageinfo?.[0];
        if (!info || !/^image\/(jpeg|png|webp)$/i.test(info.mime ?? "")) continue;
        if ((info.width ?? 0) < 800 || (info.height ?? 0) > (info.width ?? 0) * 1.15) continue;
        const candidateUrl = info.thumburl || info.url || "";
        const ok = await verifyEditorialImage(candidateUrl, "wikimedia_commons", `Wikimedia Commons · ${p.title ?? ""}`.slice(0, 120));
        if (ok) return ok;
      }
    }
  } catch {
    // Continue to next tier
  }
  return null;
}

async function fetchPexelsOrPixabay(query: string): Promise<VerifiedImage | null> {
  if (PEXELS_API_KEY) {
    try {
      const res = await fetch(
        `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=5&orientation=landscape`,
        {
          headers: { Authorization: PEXELS_API_KEY },
          signal: AbortSignal.timeout(6000),
        },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          photos?: Array<{ photographer?: string; src?: { landscape?: string; large2x?: string; large?: string } }>;
        };
        for (const photo of json.photos ?? []) {
          const url = photo.src?.landscape || photo.src?.large2x || photo.src?.large || "";
          const ok = await verifyEditorialImage(url, "pexels", `Pexels · ${photo.photographer ?? "Stock"}`);
          if (ok) return ok;
        }
      }
    } catch {
      // Continue to Pixabay
    }
  }

  if (PIXABAY_API_KEY) {
    try {
      const res = await fetch(
        `https://pixabay.com/api/?key=${encodeURIComponent(PIXABAY_API_KEY)}&q=${encodeURIComponent(query)}&image_type=photo&orientation=horizontal&min_width=800&per_page=5&safesearch=true`,
        { signal: AbortSignal.timeout(6000) },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          hits?: Array<{ largeImageURL?: string; user?: string }>;
        };
        for (const hit of json.hits ?? []) {
          const ok = await verifyEditorialImage(hit.largeImageURL ?? "", "pixabay", `Pixabay · ${hit.user ?? "Stock"}`);
          if (ok) return ok;
        }
      }
    } catch {
      // Continue to NASA/Openverse
    }
  }
  return null;
}

async function fetchNasaOrOpenverse(query: string): Promise<VerifiedImage | null> {
  // NASA Image & Video Library (no key required)
  try {
    const res = await fetch(
      `https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=image&page_size=3`,
      { signal: AbortSignal.timeout(6000) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        collection?: {
          items?: Array<{
            data?: Array<{ title?: string }>;
            links?: Array<{ href?: string; render?: string }>;
          }>;
        };
      };
      for (const item of json.collection?.items ?? []) {
        const href = item.links?.find((l) => l.render === "image")?.href;
        if (href) {
          const ok = await verifyEditorialImage(href, "nasa_library", `NASA · ${item.data?.[0]?.title ?? "Public Domain"}`.slice(0, 120));
          if (ok) return ok;
        }
      }
    }
  } catch {
    // Continue to Openverse
  }

  // Openverse CC image search
  try {
    const headers: Record<string, string> = {};
    if (OPENVERSE_TOKEN) headers.Authorization = `Bearer ${OPENVERSE_TOKEN}`;
    const res = await fetch(
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&aspect_ratio=wide&size=large&page_size=4`,
      { headers, signal: AbortSignal.timeout(6000) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        results?: Array<{ url?: string; creator?: string; license?: string; width?: number }>;
      };
      for (const r of json.results ?? []) {
        if ((r.width ?? 0) < 800) continue;
        const ok = await verifyEditorialImage(
          r.url ?? "",
          "openverse",
          `Openverse · ${r.creator ?? "CC"} (${(r.license ?? "cc").toUpperCase()})`.slice(0, 120),
        );
        if (ok) return ok;
      }
    }
  } catch {
    // Exhausted visual cascade
  }
  return null;
}

async function resolveVisualWaterfall(
  item: CandidateItem,
  keywords: string[],
  prefetchedOgUrl: string | null,
): Promise<VerifiedImage | null> {
  const query = keywords.slice(0, 3).join(" ").trim() || CATEGORY_KEYWORDS[item.category] || "global news";
  const categoryQuery = CATEGORY_KEYWORDS[item.category] || "global news photography";

  // Pass 1: Exact article og:image first (prevents unrelated RSS feed thumbnail bleed), then RSS enclosure
  const ogVerified = await resolveOgImage(prefetchedOgUrl, item.sourceName);
  if (ogVerified) return ogVerified;
  const rssVerified = await verifyEditorialImage(item.imageUrl, "rss_enclosure", item.sourceName);
  if (rssVerified) return rssVerified;

  // Pass 2: Wikimedia Commons & Wikipedia PageImages
  const wikiVerified = await fetchWikimediaAndWikipedia(query);
  if (wikiVerified) return wikiVerified;

  // Pass 3: Pexels & Pixabay HD stock
  const stockVerified = await fetchPexelsOrPixabay(query);
  if (stockVerified) return stockVerified;

  // Pass 4: NASA Image Library & Openverse (plus category-matched fallback query)
  const tier4Verified = await fetchNasaOrOpenverse(query);
  if (tier4Verified) return tier4Verified;

  const fallbackStock = await fetchPexelsOrPixabay(categoryQuery);
  if (fallbackStock) return fallbackStock;

  return await fetchWikimediaAndWikipedia(categoryQuery);
}

async function fetchRssCandidates(): Promise<CandidateItem[]> {
  const parser = new XMLParser({ ignoreAttributes: false, trimValues: true });
  const results = await Promise.all(
    RSS_SOURCES.map(async (source): Promise<CandidateItem[]> => {
      try {
        const res = await fetch(source.url, {
          headers: {
            "User-Agent": "BanglarVoiceIngest/2.1",
            Accept: "application/rss+xml,application/xml,text/xml,*/*",
          },
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) return [];
        const parsed = parser.parse(await res.text());
        const rawItems = parsed?.rss?.channel?.item ?? parsed?.feed?.entry ?? [];
        const list = Array.isArray(rawItems) ? rawItems : [rawItems];
        const items: CandidateItem[] = [];
        for (const entry of list.slice(0, MAX_ITEMS_PER_SOURCE)) {
          const rec = entry as Record<string, unknown>;
          const rawLink = rec.link;
          const linkStr =
            typeof rawLink === "string"
              ? rawLink
              : asText((rawLink as Record<string, unknown>)?.["@_href"]);
          const sourceUrl = canonicalSourceUrl(linkStr);
          if (!isSafePublicHttpsUrl(sourceUrl)) continue;
          const title = stripBoilerplate(asText(rec.title));
          const summaryText = stripBoilerplate(
            asText(rec["content:encoded"]) || asText(rec.description) || asText(rec.summary),
          );
          if (title.length < 10 || summaryText.length < 60) continue;
          const pubRaw = asText(rec.pubDate) || asText(rec.published) || asText(rec.updated);
          const pubDate = pubRaw ? new Date(pubRaw) : new Date();
          const publishedAtUtc = Number.isNaN(pubDate.getTime())
            ? new Date().toISOString()
            : pubDate.toISOString();
          items.push({
            title,
            sourceUrl,
            summaryText,
            imageUrl: extractRssImageUrl(rec),
            publishedAtUtc,
            sourceName: source.name,
            category: source.category,
            sourceLang: source.lang,
          });
        }
        return items;
      } catch {
        return [];
      }
    }),
  );
  return results.flat();
}

function makeSlug(title: string, sourceUrl: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  let hash = 0;
  for (let i = 0; i < sourceUrl.length; i++) {
    hash = ((hash << 5) - hash + sourceUrl.charCodeAt(i)) | 0;
  }
  const suffix = Math.abs(hash).toString(36).slice(0, 8);
  return `${ascii || "bv-news"}-${suffix}`;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST" && req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }
  if (!SUPABASE_URL || !SERVICE_ROLE) {
    return jsonResponse({ error: "Supabase service environment not configured" }, 500);
  }
  if (!isAuthorized(req)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const body = req.method === "POST"
    ? await req.json().catch(() => ({})) as { dry_run?: boolean }
    : {};
  const dryRun = Boolean(body.dry_run || new URL(req.url).searchParams.get("dry_run") === "1");

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const startedAt = Date.now();
  const candidates = await fetchRssCandidates();
  let inserted = 0;
  let duplicates = 0;
  let rejected = 0;
  const rejectReasons: Record<string, number> = {};
  const visualTiers: Record<string, number> = {};
  const sampleItems: Array<Record<string, unknown>> = [];
  let lastDbError: { code: string | null; message: string } | null = null;
  const aiStats: AiStats = {
    calls: 0,
    ok: 0,
    failed: 0,
    skipped_existing: 0,
    last_status: null,
    last_provider: null,
    last_error: null,
    last_output_chars: null,
    last_word_count: null,
  };

  const recordReject = (reason: string) => {
    rejected += 1;
    rejectReasons[reason] = (rejectReasons[reason] ?? 0) + 1;
  };

  // Pre-filter URLs already stored in public.articles to conserve free-tier AI & stay within pg_net timeout
  const uniqueUrls = [...new Set(candidates.map((c) => c.sourceUrl))];
  const existingUrls = new Set<string>();
  if (uniqueUrls.length > 0) {
    const { data: existingRows } = await supabase
      .from("articles")
      .select("source_url")
      .in("source_url", uniqueUrls);
    for (const row of existingRows ?? []) {
      if (row && typeof row.source_url === "string") {
        existingUrls.add(row.source_url);
      }
    }
  }

  const seenUrls = new Set<string>();
  for (const item of candidates) {
    if (inserted >= MAX_INSERTS_PER_RUN || aiStats.calls >= MAX_AI_CALLS_PER_RUN) break;
    if (seenUrls.has(item.sourceUrl)) continue;
    seenUrls.add(item.sourceUrl);

    if (existingUrls.has(item.sourceUrl)) {
      duplicates += 1;
      aiStats.skipped_existing += 1;
      continue;
    }

    if (aiStats.calls > 0) {
      await new Promise((r) => setTimeout(r, 1000));
    }

    const pageData = await fetchSourcePageData(item.sourceUrl);
    const bilingual = await generateBilingualCopyAndKeywords(item, pageData.extractedText, aiStats);
    if (aiStats.last_status === 503 && (aiStats.last_error ?? "").includes("no_healthy_provider")) {
      break;
    }
    const boundedBn = enforceWordBounds(bilingual.bodyBn);
    if (!boundedBn.ok) {
      recordReject("under_300_words");
      continue;
    }
    if (!/[\u0980-\u09FF]/.test(boundedBn.text)) {
      recordReject("non_bangla_body");
      continue;
    }

    const visual = await resolveVisualWaterfall(item, bilingual.keywords, pageData.ogImageUrl);
    if (!visual) {
      recordReject("no_verified_image");
      continue;
    }
    visualTiers[visual.source] = (visualTiers[visual.source] ?? 0) + 1;

    const publishedAtBdt = formatBdtTimestamp(item.publishedAtUtc);
    const slug = makeSlug(bilingual.titleEn || bilingual.titleBn, item.sourceUrl);
    const excerptBn = boundedBn.text.slice(0, 220);

    if (dryRun) {
      inserted += 1;
      if (sampleItems.length < 3) {
        sampleItems.push({
          slug,
          title_bn: bilingual.titleBn,
          title_en: bilingual.titleEn,
          word_count: boundedBn.wordCount,
          image_url: visual.url,
          image_source: visual.source,
          published_at_bdt: publishedAtBdt,
        });
      }
      continue;
    }

    // Omit `id` so Postgres generates a valid UUID via DEFAULT gen_random_uuid()
    const { data, error } = await supabase
      .from("articles")
      .upsert(
        {
          slug,
          tenant_id: "banglarvoice-main",
          title_bn: bilingual.titleBn,
          headline_bn: bilingual.titleBn,
          content_bn: boundedBn.text,
          deck_bn: excerptBn,
          body_paragraphs_json: [boundedBn.text],
          title_en: bilingual.titleEn,
          content_en: bilingual.bodyEn,
          category: item.category,
          image_url: visual.url,
          thumbnail_url: visual.url,
          featured_image: visual.url,
          photo_credit: visual.credit,
          source_name: item.sourceName,
          source_url: item.sourceUrl,
          word_count: boundedBn.wordCount,
          published_at: item.publishedAtUtc,
          published_at_bdt: publishedAtBdt,
          published_label: publishedAtBdt,
          status: "published",
          is_demo: false,
          created_at_utc: Date.parse(item.publishedAtUtc) || Date.now(),
        },
        { onConflict: "source_url", ignoreDuplicates: true },
      )
      .select("id");

    if (error) {
      if (error.code === "23505") {
        duplicates += 1;
      } else {
        lastDbError = {
          code: error.code ?? null,
          message: String(error.message ?? "db_error").slice(0, 180),
        };
        recordReject("db_insert_error");
      }
      continue;
    }
    if (!data || data.length === 0) {
      duplicates += 1;
    } else {
      inserted += 1;
    }
  }

  return jsonResponse({
    ok: true,
    dry_run: dryRun,
    pipeline: "supabase-edge-ingest-14m-v2.1",
    render_dependency: false,
    duration_ms: Date.now() - startedAt,
    fetched: candidates.length,
    inserted,
    duplicates,
    rejected,
    reject_reasons: rejectReasons,
    visual_tiers: visualTiers,
    ai_stats: aiStats,
    ...(lastDbError ? { last_db_error: lastDbError } : {}),
    ...(dryRun ? { samples: sampleItems } : {}),
  });
});
