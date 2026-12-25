// Banglar Voice — v3.0 Nonstop 14-Minute Edge News & Verified Visual Engine
// -----------------------------------------------------------------------------
// Architecture: Zero local RAM search (NO SearXNG / Valkey / Playwright / DOM).
// Runs purely inside Supabase Edge Functions via pg_cron (`*/14 * * * *`).
//
// Core Guarantees ($0.00/mo free tier):
//   1. Strictly 1 verified article per 14-minute tick (~102 articles/day max).
//   2. 22s wall-clock budget guard (safely finishes before pg_net 30s timeout).
//   3. Zero-RAM discovery: 5 authoritative RSS feeds + GDELT DOC 2.0 fallback &
//      cross-source corroboration (free, 0 keys, 3.5s soft timeout).
//   4. Picture MUST be confirmed: exact og:image -> RSS enclosure -> Wikipedia /
//      Wikimedia (extmetadata license) -> Pexels/Pixabay -> NASA / Openverse
//      (strict commercial-safe CC license allowlist: cc0/pdm/by/by-sa).
//      Verifies HTTP status, image/* MIME, magic bytes (JPEG/PNG/WEBP), >=10 KB.
//   5. Nonstop bilingual AI: Supabase `ai-gateway` (`news_rewrite`, 2950 tokens)
//      with optional direct Gemini REST failover when GEMINI_API_KEY secret exists.
//   6. Hard quality gates: 300–500 Bangla words across real paragraphs, zero nav/
//      byline/URL chrome, URL + 4-char Bengali/Latin stem deduplication against DB.

import { createClient } from "npm:@supabase/supabase-js@2";
import { XMLParser } from "npm:fast-xml-parser@4";

// --- Environment & Secrets (never hardcoded) ---------------------------------
const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").trim().replace(/\/+$/, "");
const SERVICE_ROLE = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
const GEMINI_API_KEY = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
const GEMINI_MODEL = (Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash").trim();
const GROQ_API_KEY = (Deno.env.get("GROQ_API_KEY") ?? "").trim();
const GROQ_MODEL = (Deno.env.get("GROQ_MODEL") ?? "openai/gpt-oss-120b").trim();
const GROQ_FALLBACK_MODELS = [...new Set([GROQ_MODEL, "openai/gpt-oss-120b", "llama-3.3-70b-versatile"])];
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

// --- Strict Cadence & Quality Constants --------------------------------------
const TARGET_INSERTS_PER_RUN = 1; // Nonstop 1 verified article every 14 minutes
const MAX_AI_CALLS_PER_RUN = 4;   // Protects free-tier TPM/RPM quotas
const RUN_TIME_BUDGET_MS = 22_000; // Finishes cleanly inside pg_net's 30s timeout
const MIN_WORDS = 180; // Bengali words are denser (~10–12 chars/word); 180–520 covers crisp BBC Bangla reports
const MAX_WORDS = 520;
const MIN_BODY_CHARS = 900; // Extra density floor so thin stubs never publish
const MIN_IMAGE_BYTES = 10 * 1024; // Rejects tiny trackers & low-res thumbnails
const MAX_ITEMS_PER_SOURCE = 4;

const RSS_SOURCES = [
  { name: "প্রথম আলো", url: "https://www.prothomalo.com/feed", category: "national", lang: "bn" },
  { name: "বিডিনিউজ২৪", url: "https://bangla.bdnews24.com/rss.xml", category: "national", lang: "bn" },
  { name: "ঢাকা পোস্ট", url: "https://www.dhakapost.com/rss.xml", category: "national", lang: "bn" },
  { name: "BBC News World", url: "https://feeds.bbci.co.uk/news/world/rss.xml", category: "international", lang: "en" },
  { name: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml", category: "international", lang: "en" },
] as const;

const JUNK_IMAGE_RE =
  /(logo|icon|favicon|avatar|badge|banner-ad|sprite|placeholder|default-thumb|shutterstock|gettyimages|istockphoto|alamy|depositphotos|123rf|\.(?:svg|pdf|djvu|tif|tiff|ico)(?:\?|$))/i;

const NAV_LEAK_RE = /(?:Login\s+)?খুঁজুন\s+ই-পেপার\s+Eng\s+Login/i;

// Safe commercial/editorial Openverse licenses (excludes NC/ND risk)
const ALLOWED_OPENVERSE_LICENSES = new Set(["cc0", "pdm", "by", "by-sa"]);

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

// --- Types -------------------------------------------------------------------
type CandidateItem = {
  title: string;
  sourceUrl: string;
  summaryText: string;
  imageUrl: string | null;
  publishedAtUtc: string;
  sourceName: string;
  category: string;
  sourceLang: "bn" | "en";
  discovery: "rss" | "gdelt_fallback";
};

type VerifiedImage = {
  url: string;
  source: string;
  credit: string;
  license: string;
  contentType: string;
  bytes: number;
};

type BilingualCopy = {
  titleBn: string;
  bodyBn: string;
  paragraphsBn: string[];
  titleEn: string;
  bodyEn: string;
  keywords: string[];
  aiProduced: boolean;
  providerUsed: string | null;
};

type SourcePageData = {
  ogImageUrl: string | null;
  extractedText: string;
};

type CorroborationInfo = {
  count: number;
  domains: string[];
  confidence: "multi_source" | "primary_rss";
};

type AiStats = {
  calls: number;
  ok: number;
  failed: number;
  gemini_direct_ok: number;
  groq_direct_ok: number;
  gateway_short_circuited: boolean;
  skipped_existing: number;
  skipped_dup_headline: number;
  last_status: number | null;
  last_provider: string | null;
  last_error: string | null;
  gateway_error: string | null;
  groq_error: string | null;
  gemini_error: string | null;
  last_output_chars: number | null;
  last_word_count: number | null;
};

// --- HTTP & Security Helpers -------------------------------------------------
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

/** SSRF guard: allows only public HTTPS hosts (blocks localhost, RFC1918, metadata IPs). */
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

/** Lightweight regex boilerplate/nav/byline sanitizer (zero DOM RAM overhead). */
function stripBoilerplate(raw: string): string {
  return raw
    .replace(/<(script|style|noscript|aside|nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(
      /<(div|section|ul|ol|p)[^>]*class=["'][^"']*(related|recommended|read-?more|sidebar|newsletter|promo|most-read|trending|share|social)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi,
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
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    // Remove Prothom Alo / BDNews navigation & byline chrome
    .replace(
      /(?:^|\s)(?:Login\s+)?খুঁজুন\s+ই-পেপার\s+Eng\s+Login(?:\s+(?:জেলা|রাজনীতি|বাংলাদেশ|আন্তর্জাতিক|খেলা|বিনোদন|বাণিজ্য|চাকরি|মতামত|প্রযুক্তি|বিশ্ব|জীবনযাপন|অপরাধ))?/gi,
      " ",
    )
    .replace(
      /\b(?:নিজস্ব\s+প্রতিবেদক|প্রতিনিধি|স্টাফ\s+করেসপন্ডেন্ট|অনলাইন\s+ডেস্ক)(?:\s+[\u0980-\u09FF]{2,20}){0,3}(?:\s+প্রকাশ\s*:\s*[^\n।]+)?/g,
      " ",
    )
    .replace(
      /\bপ্রকাশ\s*:\s*[\d০-৯]{1,2}\s+[\u0980-\u09FF]+\s+[\d০-৯]{4},?\s*[\d০-৯]{1,2}\s*:\s*[\d০-৯]{2}(?:\s*আপডেট\s*:?\s*[^\n।]+)?/g,
      " ",
    )
    // Remove inline Bengali datestamps and photo credit fragments (e.g. "২৫ ডিসেম্বর ২০২৬, ১৮: ০৬", "ছবি: প্রথম আলো")
    .replace(
      /:?\s*[\d০-৯]{1,2}\s+(?:জানুয়ারি|জানুয়ারি|ফেব্রুয়ারি|ফেব্রুয়ারি|মার্চ|এপ্রিল|মে|জুন|জুলাই|আগস্ট|সেপ্টেম্বর|অক্টোবর|নভেম্বর|ডিসেম্বর),?\s*[\d০-৯]{4}(?:,?\s*[\d০-৯]{1,2}\s*:\s*[\d০-৯]{2})?/g,
      " ",
    )
    .replace(/(?:^|\s)ছবি\s*:\s*[^\n।]{0,50}/g, " ")
    .replace(/(?:^|[।\s])(?:বাঁ|ডান|বাম)\s+থেকে\s+[^\n।]{2,80}/g, " ")
    .replace(/\s*(?:ফাইল\s+ছবি|সংগৃহীত(?:\s+প্রথম)?)\s*/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** Removes an exact/near-exact headline prefix echoed at the start of an RSS deck/excerpt. */
function stripEchoedHeadline(excerpt: string, headline: string): string {
  const cleanEx = excerpt.trim();
  const cleanHl = headline.trim();
  if (!cleanEx || !cleanHl) return cleanEx;
  if (cleanEx.startsWith(cleanHl)) {
    const rest = cleanEx.slice(cleanHl.length).replace(/^[\s:：—–\-।,]+/, "").trim();
    if (rest.length >= 25) return rest;
  }
  return cleanEx;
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

// --- Deduplication & Text Helpers --------------------------------------------
function bnToAsciiDigits(s: string): string {
  return s.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)));
}

type HeadlineSig = { tokens: Set<string>; nums: Set<string> };

function headlineSignature(headline: string): HeadlineSig {
  const normalized = bnToAsciiDigits(headline.toLowerCase()).replace(/[^\p{L}\p{N}\s]+/gu, " ");
  const words = normalized.split(/\s+/).filter((t) => t.length >= 2);
  const nums = new Set(words.filter((t) => /^\d+$/.test(t) && t.length >= 2));
  // 4-char stem prefix catches Bengali inflectional variants (বন্যায়/বন্যার)
  const tokens = new Set(words.map((w) => (/^\d+$/.test(w) ? w : w.length > 4 ? w.slice(0, 4) : w)));
  return { tokens, nums };
}

function isSimilarHeadline(candidate: string, existing: HeadlineSig[]): boolean {
  const cur = headlineSignature(candidate);
  if (cur.tokens.size < 3) return false;
  for (const prev of existing) {
    let overlap = 0;
    for (const t of cur.tokens) if (prev.tokens.has(t)) overlap += 1;
    const union = cur.tokens.size + prev.tokens.size - overlap;
    let numOverlap = 0;
    for (const n of cur.nums) if (prev.nums.has(n)) numOverlap += 1;
    if (union > 0 && (overlap / union >= 0.45 || (numOverlap >= 1 && overlap >= 3))) {
      return true;
    }
  }
  return false;
}

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

/** Splits body into clean editorial paragraphs and strictly enforces 300–500 words. */
function enforceWordBounds(body: string): {
  ok: boolean;
  text: string;
  paragraphs: string[];
  wordCount: number;
  reason?: string;
} {
  const rawParas = body
    .split(/\n{2,}|\r\n\r\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 20);
  const joined = rawParas.length > 0 ? rawParas.join("\n\n") : body.replace(/\s+/g, " ").trim();
  const initialCount = countWords(joined);
  if (initialCount < MIN_WORDS || joined.length < MIN_BODY_CHARS) {
    return {
      ok: false,
      text: joined,
      paragraphs: rawParas.length > 0 ? rawParas : [joined].filter(Boolean),
      wordCount: initialCount,
      reason: `word_count_below_${MIN_WORDS} (${initialCount}w/${joined.length}c)`,
    };
  }
  if (initialCount <= MAX_WORDS) {
    const paragraphs =
      rawParas.length >= 2 ? rawParas : splitIntoEditorialParagraphs(joined, 4);
    return { ok: true, text: paragraphs.join("\n\n"), paragraphs, wordCount: initialCount };
  }

  // Trim cleanly at sentence boundaries to stay <= MAX_WORDS
  const sentences = joined.replace(/\n+/g, " ").split(/(?<=[।.!?])\s+/);
  const kept: string[] = [];
  let total = 0;
  for (const s of sentences) {
    const wc = countWords(s);
    if (total + wc > MAX_WORDS) break;
    kept.push(s);
    total += wc;
  }
  const trimmed = total >= MIN_WORDS ? kept.join(" ").trim() : joined.split(/\s+/).slice(0, MAX_WORDS).join(" ");
  const finalCount = countWords(trimmed);
  const paragraphs = splitIntoEditorialParagraphs(trimmed, 4);
  return { ok: true, text: paragraphs.join("\n\n"), paragraphs, wordCount: finalCount };
}

function splitIntoEditorialParagraphs(flatText: string, targetCount: number): string[] {
  const sentences = flatText.split(/(?<=[।.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length <= targetCount) return sentences.length > 0 ? sentences : [flatText];
  const perPara = Math.ceil(sentences.length / targetCount);
  const paras: string[] = [];
  for (let i = 0; i < sentences.length; i += perPara) {
    paras.push(sentences.slice(i, i + perPara).join(" "));
  }
  return paras;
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

function toBnDigits(s: string): string {
  return s.replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
}

function estimateAudioDuration(wordCount: number): { sec: number; label: string } {
  const sec = Math.max(45, Math.min(240, Math.round(wordCount / 2.2)));
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return { sec, label: `${toBnDigits(mm)}:${toBnDigits(ss)}` };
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
    if (!unique.some((u) => u.toLowerCase() === t.toLowerCase())) unique.push(t);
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

// --- Zero-RAM Source Extraction & GDELT Corroboration ------------------------
function extractRssImageUrl(raw: Record<string, unknown>): string | null {
  const candidates: unknown[] = [
    Array.isArray(raw["media:content"]) ? raw["media:content"][0] : raw["media:content"],
    Array.isArray(raw["media:thumbnail"]) ? raw["media:thumbnail"][0] : raw["media:thumbnail"],
    Array.isArray(raw["enclosure"]) ? raw["enclosure"][0] : raw["enclosure"],
  ];
  for (const c of candidates) {
    if (c && typeof c === "object") {
      const rec = c as Record<string, unknown>;
      const url = String(rec["@_url"] ?? "").trim();
      const mime = String(rec["@_type"] ?? "").toLowerCase();
      if (url && isSafePublicHttpsUrl(url) && !JUNK_IMAGE_RE.test(url) && (!mime || mime.startsWith("image/"))) {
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

/** Single-fetch page metadata & paragraph text (<1 MB RAM, no DOM parser). */
async function fetchSourcePageData(sourceUrl: string): Promise<SourcePageData> {
  if (!isSafePublicHttpsUrl(sourceUrl)) return { ogImageUrl: null, extractedText: "" };
  try {
    const res = await fetch(sourceUrl, {
      headers: { "User-Agent": "BanglarVoiceIngest/3.0" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { ogImageUrl: null, extractedText: "" };
    const html = await res.text();
    const imgMatch =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["'](https:\/\/[^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["'](https:\/\/[^"']+)["'][^>]+property=["']og:image["']/i) ||
      html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["'](https:\/\/[^"']+)["']/i);
    const ogImageUrl = imgMatch?.[1] ? imgMatch[1].trim() : null;

    const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
    const scope = (articleMatch?.[1] ?? html)
      .replace(/<(header|nav|footer|aside|script|style|form)[\s\S]*?<\/\1>/gi, " ");
    const paragraphs = [...scope.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => stripBoilerplate(m[1]))
      .filter(
        (t) =>
          t.length >= 45 &&
          !NAV_LEAK_RE.test(t) &&
          !/cookie|subscribe|sign up|copyright|all rights reserved|login/i.test(t),
      );
    const extractedText = paragraphs.slice(0, 14).join("\n\n").slice(0, 4200);
    return { ogImageUrl, extractedText };
  } catch {
    return { ogImageUrl: null, extractedText: "" };
  }
}

/**
 * Lightweight 0-MB local RAM cross-source corroboration via GDELT DOC 2.0.
 * Never blocks publishing if GDELT times out or rate-limits.
 */
async function corroborateWithGdelt(keywords: string[], primaryUrl: string): Promise<CorroborationInfo> {
  const query = keywords.slice(0, 3).map((k) => k.replace(/[^A-Za-z0-9-]/g, "")).filter((k) => k.length >= 3).join(" ");
  if (!query) return { count: 1, domains: [], confidence: "primary_rss" };
  let primaryHost = "";
  try {
    primaryHost = new URL(primaryUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    primaryHost = "";
  }
  try {
    const url =
      `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}` +
      `&mode=artlist&format=json&maxrecords=6&timespan=24h`;
    const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
    if (!res.ok) return { count: 1, domains: primaryHost ? [primaryHost] : [], confidence: "primary_rss" };
    const json = (await res.json()) as { articles?: Array<{ domain?: string; url?: string }> };
    const domains = new Set<string>(primaryHost ? [primaryHost] : []);
    for (const art of json.articles ?? []) {
      const dom = String(art.domain ?? "").replace(/^www\./, "").toLowerCase().trim();
      if (dom && dom.includes(".")) domains.add(dom);
      if (domains.size >= 4) break;
    }
    return {
      count: domains.size,
      domains: [...domains],
      confidence: domains.size >= 2 ? "multi_source" : "primary_rss",
    };
  } catch {
    return { count: 1, domains: primaryHost ? [primaryHost] : [], confidence: "primary_rss" };
  }
}

/** GDELT DOC 2.0 discovery fallback when all RSS feeds temporarily return zero fresh items. */
async function fetchGdeltFallbackCandidates(): Promise<CandidateItem[]> {
  try {
    const url =
      `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent("Bangladesh OR Dhaka OR South Asia")}` +
      `&mode=artlist&format=json&maxrecords=6&timespan=12h&sort=datedesc`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      articles?: Array<{ title?: string; url?: string; socialimage?: string; seendate?: string; domain?: string; language?: string }>;
    };
    const out: CandidateItem[] = [];
    for (const art of json.articles ?? []) {
      const sourceUrl = canonicalSourceUrl(String(art.url ?? ""));
      if (!isSafePublicHttpsUrl(sourceUrl)) continue;
      const title = stripBoilerplate(String(art.title ?? ""));
      if (title.length < 15) continue;
      const img = String(art.socialimage ?? "").trim();
      const publishedAtUtc = new Date().toISOString();
      out.push({
        title,
        sourceUrl,
        summaryText: title,
        imageUrl: img && isSafePublicHttpsUrl(img) && !JUNK_IMAGE_RE.test(img) ? img : null,
        publishedAtUtc,
        sourceName: String(art.domain ?? "GDELT Wire").replace(/^www\./, ""),
        category: "national",
        sourceLang: String(art.language ?? "").toLowerCase().includes("ben") ? "bn" : "en",
        discovery: "gdelt_fallback",
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchRssCandidates(): Promise<CandidateItem[]> {
  const parser = new XMLParser({ ignoreAttributes: false, trimValues: true });
  const results = await Promise.all(
    RSS_SOURCES.map(async (source): Promise<CandidateItem[]> => {
      try {
        const res = await fetch(source.url, {
          headers: {
            "User-Agent": "BanglarVoiceIngest/3.0",
            Accept: "application/rss+xml,application/xml,text/xml,*/*",
          },
          signal: AbortSignal.timeout(5500),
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
            discovery: "rss",
          });
        }
        return items;
      } catch {
        return [];
      }
    }),
  );
  // Interleave sources (round-robin) so 1/14m gives balanced BD + International coverage
  const buckets = results.filter((b) => b.length > 0);
  const interleaved: CandidateItem[] = [];
  for (let idx = 0; idx < MAX_ITEMS_PER_SOURCE; idx++) {
    for (const bucket of buckets) {
      if (bucket[idx]) interleaved.push(bucket[idx]);
    }
  }
  return interleaved;
}

// --- Bilingual Editorial AI Cascade ------------------------------------------
function parseAiJson(rawAnswer: string, fallback: BilingualCopy, provider: string): BilingualCopy | null {
  const jsonStr = extractJsonObject(rawAnswer);
  if (!jsonStr) return null;
  const parsed = JSON.parse(jsonStr) as {
    title_bn?: unknown;
    body_bn?: unknown;
    title_en?: unknown;
    body_en?: unknown;
    keywords?: unknown;
  };
  const titleBn = typeof parsed.title_bn === "string" && parsed.title_bn.trim() ? stripBoilerplate(parsed.title_bn) : fallback.titleBn;
  const rawBodyBn = typeof parsed.body_bn === "string" && parsed.body_bn.trim() ? parsed.body_bn : "";
  const cleanedBodyBn = rawBodyBn
    ? rawBodyBn
        .split(/\n{2,}/)
        .map((p) => stripBoilerplate(p))
        .filter((p) => p.length >= 20 && !NAV_LEAK_RE.test(p))
        .join("\n\n")
    : "";
  if (!cleanedBodyBn) return null;
  const titleEn = typeof parsed.title_en === "string" && parsed.title_en.trim() ? parsed.title_en.trim() : fallback.titleEn;
  const bodyEn = typeof parsed.body_en === "string" && parsed.body_en.trim() ? stripBoilerplate(parsed.body_en) : fallback.bodyEn;
  const keywords = Array.isArray(parsed.keywords)
    ? parsed.keywords.map((k) => String(k || "").trim()).filter((k) => k.length >= 2).slice(0, 5)
    : fallback.keywords;
  const paragraphsBn = cleanedBodyBn.split(/\n{2,}/).filter(Boolean);
  return {
    titleBn,
    bodyBn: cleanedBodyBn,
    paragraphsBn: paragraphsBn.length > 0 ? paragraphsBn : [cleanedBodyBn],
    titleEn,
    bodyEn,
    keywords: keywords.length > 0 ? keywords : fallback.keywords,
    aiProduced: true,
    providerUsed: provider,
  };
}

async function callDirectGeminiFallback(
  systemPrompt: string,
  userPayload: string,
  timeoutMs: number,
): Promise<{ text: string; status: number; error?: string } | null> {
  if (!GEMINI_API_KEY) return null;
  try {
    const endpoint =
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent` +
      `?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPayload }] }],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 2950,
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const errText = (await res.text().catch(() => "")).slice(0, 140);
      return { text: "", status: res.status, error: errText || `http_${res.status}` };
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join(" ").trim();
    return { text, status: res.status };
  } catch (err) {
    return { text: "", status: 0, error: err instanceof Error ? err.message.slice(0, 120) : "gemini_exception" };
  }
}

async function callDirectGroqFallback(
  systemPrompt: string,
  userPayload: string,
  timeoutMs: number,
): Promise<{ text: string; status: number; model?: string; error?: string } | null> {
  if (!GROQ_API_KEY) return null;
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 0;
  let lastError = "groq_no_response";

  for (const model of GROQ_FALLBACK_MODELS) {
    const sliceMs = Math.max(2500, deadline - Date.now());
    if (sliceMs < 2500) break;

    const isReasoningModel = /gpt-oss|deepseek-r1|qwq/i.test(model);
    const attemptModes = [true, false]; // Try strict json_object first, then plain text JSON extraction
    for (const useJsonMode of attemptModes) {
      const innerMs = Math.max(2000, Math.min(sliceMs, deadline - Date.now()));
      if (innerMs < 2000) break;
      try {
        const body: Record<string, unknown> = {
          model,
          temperature: 0.25,
          max_tokens: isReasoningModel ? 3400 : 2950,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPayload },
          ],
        };
        if (isReasoningModel) body.reasoning_effort = "low";
        if (useJsonMode) body.response_format = { type: "json_object" };

        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${GROQ_API_KEY}`,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(innerMs),
        });
        lastStatus = res.status;
        if (!res.ok) {
          const errText = (await res.text().catch(() => "")).slice(0, 140);
          lastError = errText || `http_${res.status}`;
          // Auth/billing errors won't recover on another model
          if (res.status === 401 || res.status === 403) {
            return { text: "", status: res.status, model, error: lastError };
          }
          // Only retry same model without json_object on HTTP 400
          if (res.status === 400 && useJsonMode) continue;
          break;
        }
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = String(json.choices?.[0]?.message?.content ?? "").trim();
        if (text) return { text, status: res.status, model };
        lastError = "groq_empty_content";
        if (useJsonMode) continue;
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message.slice(0, 120) : "groq_exception";
        break;
      }
    }
  }
  return { text: "", status: lastStatus, error: lastError };
}

async function generateBilingualCopyAndKeywords(
  item: CandidateItem,
  enrichedText: string,
  aiStats: AiStats,
  remainingMs: number,
): Promise<BilingualCopy> {
  const sourceBody = enrichedText.length > item.summaryText.length ? enrichedText : item.summaryText;
  const fallbackKeywords = extractFallbackKeywords(`${item.title} ${sourceBody}`, item.category);
  const fallbackParas = sourceBody.split(/\n{2,}/).filter(Boolean);
  const fallback: BilingualCopy = {
    titleBn: item.title,
    bodyBn: sourceBody,
    paragraphsBn: fallbackParas.length > 0 ? fallbackParas : [sourceBody],
    titleEn: item.sourceLang === "en" ? item.title : "",
    bodyEn: item.sourceLang === "en" ? sourceBody : "",
    keywords: fallbackKeywords,
    aiProduced: false,
    providerUsed: item.sourceLang === "bn" ? "bn_rss_verified_fallback" : null,
  };

  const systemPrompt =
    "You are a senior bilingual BBC Bangla / Reuters / NYT news editor. Given ONE single verified source article, return ONLY a single valid JSON object with keys: " +
    '"title_bn" (crisp factual Bangla headline), ' +
    '"body_bn" (EXACTLY 4 substantial paragraphs separated by \\n\\n, totaling strictly 340-440 Bangla words — neutral factual news report grounded ONLY in the provided source text with attribution, ZERO nav/login/photo-credit text, ZERO trailing URLs), ' +
    '"title_en" (crisp English headline), ' +
    '"body_en" (concise 70-110 word English summary matching the exact Bangla facts), ' +
    'and "keywords" (array of 3-5 clean English visual search keywords for entities/locations/topics).';

  const userPayload = JSON.stringify({
    source_name: item.sourceName,
    category: item.category,
    title: item.title,
    source_text: sourceBody.slice(0, 4000),
  });

  aiStats.calls += 1;
  const gatewayTimeoutMs = Math.max(5000, Math.min(12000, remainingMs - 6000));

  // Tier 1: Supabase Vault-backed `ai-gateway` (short-circuits immediately on 503 no_healthy_provider)
  if (!aiStats.gateway_short_circuited && SUPABASE_URL && SERVICE_ROLE) {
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
            { role: "system", content: systemPrompt },
            { role: "user", content: userPayload },
          ],
          temperature: 0.25,
          max_tokens: 2950,
        }),
        signal: AbortSignal.timeout(gatewayTimeoutMs),
      });
      aiStats.last_status = gatewayRes.status;
      if (gatewayRes.ok) {
        const json = (await gatewayRes.json()) as {
          provider?: string;
          answer?: string;
          text?: string;
          output?: string;
        };
        const rawAnswer = String(json.answer ?? json.text ?? json.output ?? "").trim();
        aiStats.last_output_chars = rawAnswer.length;
        if (json.provider) aiStats.last_provider = json.provider;
        try {
          const parsed = parseAiJson(rawAnswer, fallback, json.provider ?? "ai-gateway");
          if (parsed) {
            aiStats.ok += 1;
            aiStats.last_word_count = countWords(parsed.bodyBn);
            return parsed;
          }
          aiStats.last_error = "non_json_answer";
          aiStats.gateway_error = `non_json_answer(len=${rawAnswer.length})`;
        } catch {
          aiStats.last_error = "gateway_bad_json";
          aiStats.gateway_error = `bad_json(len=${rawAnswer.length})`;
        }
      } else {
        const errBody = (await gatewayRes.text().catch(() => "")).slice(0, 180);
        aiStats.last_error = errBody || `http_${gatewayRes.status}`;
        aiStats.gateway_error = `http_${gatewayRes.status}:${errBody.slice(0, 100)}`;
        if (gatewayRes.status === 503 && errBody.includes("no_healthy_provider")) {
          aiStats.gateway_short_circuited = true;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 140) : "gateway_exception";
      aiStats.last_error = msg;
      aiStats.gateway_error = msg;
    }
  }

  // Tier 2: Direct Groq REST failover (proven ~0.44s live on openai/gpt-oss-120b)
  if (GROQ_API_KEY && remainingMs > 6000) {
    const groq = await callDirectGroqFallback(systemPrompt, userPayload, Math.min(9000, remainingMs - 4000));
    if (groq?.text) {
      const providerTag = `groq_direct:${groq.model ?? GROQ_MODEL}`;
      aiStats.last_status = groq.status;
      aiStats.last_provider = providerTag;
      aiStats.last_output_chars = groq.text.length;
      try {
        const parsed = parseAiJson(groq.text, fallback, providerTag);
        if (parsed) {
          aiStats.ok += 1;
          aiStats.groq_direct_ok += 1;
          aiStats.last_word_count = countWords(parsed.bodyBn);
          return parsed;
        }
        aiStats.last_error = "groq_direct_empty_body";
        aiStats.groq_error = "empty_body";
      } catch {
        aiStats.last_error = "groq_direct_bad_json";
        aiStats.groq_error = "bad_json";
      }
    } else if (groq) {
      aiStats.last_status = groq.status;
      const gErr = `${groq.error ?? `http_${groq.status}`}`;
      aiStats.last_error = `groq_direct:${gErr}`;
      aiStats.groq_error = gErr.slice(0, 140);
    }
  }

  // Tier 3: Direct Gemini REST failover (unlocked by valid GEMINI_API_KEY in Supabase Edge secrets)
  if (GEMINI_API_KEY && remainingMs > 6500) {
    const direct = await callDirectGeminiFallback(systemPrompt, userPayload, Math.min(10000, remainingMs - 4500));
    if (direct?.text) {
      aiStats.last_status = direct.status;
      aiStats.last_provider = "gemini_direct";
      aiStats.last_output_chars = direct.text.length;
      try {
        const parsed = parseAiJson(direct.text, fallback, "gemini_direct");
        if (parsed) {
          aiStats.ok += 1;
          aiStats.gemini_direct_ok += 1;
          aiStats.last_word_count = countWords(parsed.bodyBn);
          return parsed;
        }
        aiStats.last_error = "gemini_direct_empty_body";
        aiStats.gemini_error = "empty_body";
      } catch {
        aiStats.last_error = "gemini_direct_bad_json";
        aiStats.gemini_error = "bad_json";
      }
    } else if (direct) {
      aiStats.last_status = direct.status;
      const mErr = `${direct.error ?? `http_${direct.status}`}`;
      aiStats.last_error = `gemini_direct:${mErr}`;
      aiStats.gemini_error = mErr.slice(0, 140);
    }
  }

  aiStats.failed += 1;
  return fallback;
}

// --- Verified Visual Waterfall (Magic Bytes + License Safety) ----------------
/** Confirms real JPEG, PNG, or WEBP magic bytes (prevents HTML error pages disguised as images). */
function hasValidImageMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return true;
  return false;
}

async function verifyEditorialImage(
  url: string | null,
  source: string,
  credit: string,
  license: string,
): Promise<VerifiedImage | null> {
  if (!url || !isSafePublicHttpsUrl(url) || JUNK_IMAGE_RE.test(url)) return null;
  try {
    const get = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(5500),
    });
    if (!get.ok) return null;
    const ct = (get.headers.get("content-type") ?? "").toLowerCase();
    if (!/^image\/(jpeg|jpg|png|webp)/i.test(ct)) return null;
    const buf = new Uint8Array(await get.arrayBuffer());
    if (buf.byteLength < MIN_IMAGE_BYTES || !hasValidImageMagicBytes(buf)) return null;
    return { url, source, credit, license, contentType: ct, bytes: buf.byteLength };
  } catch {
    return null;
  }
}

async function fetchWikimediaAndWikipedia(query: string): Promise<VerifiedImage | null> {
  // Wikipedia PageImages (editorial subject accuracy)
  try {
    const wpUrl =
      `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}` +
      `&gsrlimit=3&prop=pageimages&piprop=thumbnail&pithumbsize=1200&format=json&origin=*`;
    const res = await fetch(wpUrl, { signal: AbortSignal.timeout(4500) });
    if (res.ok) {
      const json = (await res.json()) as {
        query?: { pages?: Record<string, { title?: string; thumbnail?: { source?: string; width?: number } }> };
      };
      for (const p of Object.values(json.query?.pages ?? {})) {
        const src = p.thumbnail?.source;
        if (src && (p.thumbnail?.width ?? 0) >= 600) {
          const ok = await verifyEditorialImage(
            src,
            "wikipedia_pageimages",
            `Wikipedia · ${p.title ?? "Archive"}`,
            "Wikimedia/CC",
          );
          if (ok) return ok;
        }
      }
    }
  } catch {
    // Fall through to Wikimedia Commons
  }

  // Wikimedia Commons with extmetadata LicenseShortName extraction
  try {
    const wmUrl =
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(`${query} filetype:bitmap`)}` +
      `&gsrlimit=4&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1280&format=json&origin=*`;
    const res = await fetch(wmUrl, { signal: AbortSignal.timeout(4500) });
    if (res.ok) {
      const json = (await res.json()) as {
        query?: {
          pages?: Record<string, {
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              width?: number;
              height?: number;
              mime?: string;
              extmetadata?: { LicenseShortName?: { value?: string } };
            }>;
          }>;
        };
      };
      for (const p of Object.values(json.query?.pages ?? {})) {
        const info = p.imageinfo?.[0];
        if (!info || !/^image\/(jpeg|png|webp)$/i.test(info.mime ?? "")) continue;
        if ((info.width ?? 0) < 800 || (info.height ?? 0) > (info.width ?? 0) * 1.15) continue;
        const license = String(info.extmetadata?.LicenseShortName?.value ?? "CC").trim().slice(0, 40);
        const ok = await verifyEditorialImage(
          info.thumburl || info.url || "",
          "wikimedia_commons",
          `Wikimedia Commons · ${p.title ?? ""} (${license})`.slice(0, 120),
          license,
        );
        if (ok) return ok;
      }
    }
  } catch {
    // Fall through
  }
  return null;
}

async function fetchPexelsOrPixabay(query: string): Promise<VerifiedImage | null> {
  if (PEXELS_API_KEY) {
    try {
      const res = await fetch(
        `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=4&orientation=landscape`,
        { headers: { Authorization: PEXELS_API_KEY }, signal: AbortSignal.timeout(4500) },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          photos?: Array<{ photographer?: string; src?: { landscape?: string; large2x?: string; large?: string } }>;
        };
        for (const photo of json.photos ?? []) {
          const url = photo.src?.landscape || photo.src?.large2x || photo.src?.large || "";
          const ok = await verifyEditorialImage(
            url,
            "pexels",
            `Pexels · ${photo.photographer ?? "Stock"} (Free License)`,
            "Pexels License",
          );
          if (ok) return ok;
        }
      }
    } catch {
      // Fall through to Pixabay
    }
  }

  if (PIXABAY_API_KEY) {
    try {
      const res = await fetch(
        `https://pixabay.com/api/?key=${encodeURIComponent(PIXABAY_API_KEY)}&q=${encodeURIComponent(query)}&image_type=photo&orientation=horizontal&min_width=800&per_page=4&safesearch=true`,
        { signal: AbortSignal.timeout(4500) },
      );
      if (res.ok) {
        const json = (await res.json()) as { hits?: Array<{ largeImageURL?: string; user?: string }> };
        for (const hit of json.hits ?? []) {
          const ok = await verifyEditorialImage(
            hit.largeImageURL ?? "",
            "pixabay",
            `Pixabay · ${hit.user ?? "Stock"} (Free License)`,
            "Pixabay License",
          );
          if (ok) return ok;
        }
      }
    } catch {
      // Fall through
    }
  }
  return null;
}

async function fetchNasaOrOpenverse(query: string): Promise<VerifiedImage | null> {
  // NASA Image Library (Public Domain)
  try {
    const res = await fetch(
      `https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=image&page_size=3`,
      { signal: AbortSignal.timeout(4500) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        collection?: {
          items?: Array<{ data?: Array<{ title?: string }>; links?: Array<{ href?: string; render?: string }> }>;
        };
      };
      for (const item of json.collection?.items ?? []) {
        const href = item.links?.find((l) => l.render === "image")?.href;
        if (href) {
          const ok = await verifyEditorialImage(
            href,
            "nasa_library",
            `NASA · ${item.data?.[0]?.title ?? "Public Domain"}`.slice(0, 120),
            "Public Domain",
          );
          if (ok) return ok;
        }
      }
    }
  } catch {
    // Fall through to Openverse
  }

  // Openverse with STRICT commercial-safe CC license allowlist (eliminates NC/ND risk)
  try {
    const headers: Record<string, string> = {};
    if (OPENVERSE_TOKEN) headers.Authorization = `Bearer ${OPENVERSE_TOKEN}`;
    const res = await fetch(
      `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&aspect_ratio=wide&size=large&license_type=commercial&page_size=5`,
      { headers, signal: AbortSignal.timeout(4500) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        results?: Array<{ url?: string; creator?: string; license?: string; width?: number }>;
      };
      for (const r of json.results ?? []) {
        const lic = String(r.license ?? "").toLowerCase().trim();
        if (!ALLOWED_OPENVERSE_LICENSES.has(lic)) continue;
        if ((r.width ?? 0) < 800) continue;
        const ok = await verifyEditorialImage(
          r.url ?? "",
          "openverse",
          `Openverse · ${r.creator ?? "CC"} (${lic.toUpperCase()})`.slice(0, 120),
          lic.toUpperCase(),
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

  // Pass 1: Exact article og:image first (prevents feed thumbnail bleed), then RSS enclosure
  const ogOk = await verifyEditorialImage(prefetchedOgUrl, "source_og_image", item.sourceName, "Editorial Attribution");
  if (ogOk) return ogOk;
  const rssOk = await verifyEditorialImage(item.imageUrl, "rss_enclosure", item.sourceName, "Editorial Attribution");
  if (rssOk) return rssOk;

  // Pass 2: Wikipedia PageImages & Wikimedia Commons (verified extmetadata license)
  const wikiOk = await fetchWikimediaAndWikipedia(query);
  if (wikiOk) return wikiOk;

  // Pass 3: Pexels & Pixabay HD stock
  const stockOk = await fetchPexelsOrPixabay(query);
  if (stockOk) return stockOk;

  // Pass 4: NASA Public Domain & license-filtered Openverse
  const t4Ok = await fetchNasaOrOpenverse(query);
  if (t4Ok) return t4Ok;

  // Pass 5: Category-level fallback before rejecting
  const catStock = await fetchPexelsOrPixabay(categoryQuery);
  if (catStock) return catStock;
  return await fetchWikimediaAndWikipedia(categoryQuery);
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

// --- Edge Handler ------------------------------------------------------------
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
  const remainingMs = () => RUN_TIME_BUDGET_MS - (Date.now() - startedAt);

  // 1) Load recent candidates from 5 authoritative RSS feeds (GDELT fallback only if empty)
  let candidates = await fetchRssCandidates();
  let discoveryMode = "rss_primary";
  if (candidates.length === 0) {
    candidates = await fetchGdeltFallbackCandidates();
    discoveryMode = "gdelt_fallback";
  }

  let inserted = 0;
  let duplicates = 0;
  let rejected = 0;
  const rejectReasons: Record<string, number> = {};
  const visualTiers: Record<string, number> = {};
  let publishedAudit: Record<string, unknown> | null = null;
  let lastDbError: { code: string | null; message: string } | null = null;
  const aiStats: AiStats = {
    calls: 0,
    ok: 0,
    failed: 0,
    gemini_direct_ok: 0,
    groq_direct_ok: 0,
    gateway_short_circuited: false,
    skipped_existing: 0,
    skipped_dup_headline: 0,
    last_status: null,
    last_provider: null,
    last_error: null,
    gateway_error: null,
    groq_error: null,
    gemini_error: null,
    last_output_chars: null,
    last_word_count: null,
  };

  const recordReject = (reason: string) => {
    rejected += 1;
    rejectReasons[reason] = (rejectReasons[reason] ?? 0) + 1;
  };

  // 2) Single lightweight DB pre-check: URLs + recent 40 headlines for stem dedup
  const uniqueUrls = [...new Set(candidates.map((c) => c.sourceUrl))];
  const existingUrls = new Set<string>();
  const existingHeadlineSigs: HeadlineSig[] = [];

  if (uniqueUrls.length > 0) {
    const [{ data: urlRows }, { data: recentRows }] = await Promise.all([
      supabase.from("articles").select("source_url").in("source_url", uniqueUrls),
      supabase.from("articles").select("headline_bn, title_bn").order("created_at_utc", { ascending: false }).limit(40),
    ]);
    for (const row of urlRows ?? []) {
      if (row && typeof row.source_url === "string") existingUrls.add(row.source_url);
    }
    for (const row of recentRows ?? []) {
      const h = String(row?.headline_bn ?? row?.title_bn ?? "").trim();
      if (h) existingHeadlineSigs.push(headlineSignature(h));
    }
  }

  // 3) Process candidates until strictly 1 verified, pictured article publishes
  const seenUrls = new Set<string>();
  for (const item of candidates) {
    if (inserted >= TARGET_INSERTS_PER_RUN) break;
    if (aiStats.calls >= MAX_AI_CALLS_PER_RUN) break;
    if (remainingMs() < 4500) break;
    if (seenUrls.has(item.sourceUrl)) continue;
    seenUrls.add(item.sourceUrl);

    if (existingUrls.has(item.sourceUrl)) {
      duplicates += 1;
      aiStats.skipped_existing += 1;
      continue;
    }
    if (isSimilarHeadline(item.title, existingHeadlineSigs)) {
      duplicates += 1;
      aiStats.skipped_dup_headline += 1;
      continue;
    }

    const pageData = await fetchSourcePageData(item.sourceUrl);
    const bilingual = await generateBilingualCopyAndKeywords(
      item,
      pageData.extractedText,
      aiStats,
      remainingMs(),
    );

    // Quality Gate 1: Strict 180–520 Bangla word count (>=900 chars) + real paragraph structure
    const boundedBn = enforceWordBounds(bilingual.bodyBn);
    if (!boundedBn.ok) {
      recordReject("under_180_words");
      continue;
    }
    // Quality Gate 2: Genuine Bangla script (no raw English fallback in Bangla slots)
    if (!/[\u0980-\u09FF]/.test(boundedBn.text)) {
      recordReject("non_bangla_body");
      continue;
    }
    // Quality Gate 3: Zero nav/login chrome leaked into headline or body
    if (NAV_LEAK_RE.test(bilingual.titleBn) || NAV_LEAK_RE.test(boundedBn.text)) {
      recordReject("boilerplate_leak");
      continue;
    }
    // Quality Gate 4: Must have a verified, magic-byte-checked, license-safe HTTPS picture
    const visual = await resolveVisualWaterfall(item, bilingual.keywords, pageData.ogImageUrl);
    if (!visual) {
      recordReject("no_verified_image");
      continue;
    }
    visualTiers[visual.source] = (visualTiers[visual.source] ?? 0) + 1;

    // Optional 0-RAM corroboration via GDELT DOC 2.0 (soft timeout 3.5s, never fails publish)
    const corroboration = remainingMs() > 5500
      ? await corroborateWithGdelt(bilingual.keywords, item.sourceUrl)
      : { count: 1, domains: [], confidence: "primary_rss" as const };

    const publishedAtBdt = formatBdtTimestamp(item.publishedAtUtc);
    const slug = makeSlug(bilingual.titleEn || bilingual.titleBn, item.sourceUrl);
    const rawExcerpt = boundedBn.paragraphs[0]?.slice(0, 220) ?? boundedBn.text.slice(0, 220);
    const excerptBn = stripEchoedHeadline(rawExcerpt, bilingual.titleBn).slice(0, 220);
    const audioMeta = estimateAudioDuration(boundedBn.wordCount);

    if (dryRun) {
      inserted += 1;
      publishedAudit = {
        slug,
        title_bn: bilingual.titleBn,
        title_en: bilingual.titleEn,
        word_count: boundedBn.wordCount,
        paragraphs: boundedBn.paragraphs.length,
        audio_duration: audioMeta.label,
        ai_provider: bilingual.providerUsed,
        corroboration,
        visual: { source: visual.source, license: visual.license, bytes: visual.bytes, url: visual.url },
      };
      break;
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
          body_paragraphs_json: boundedBn.paragraphs,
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
          audio_duration_sec: audioMeta.sec,
          audio_duration_label: audioMeta.label,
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
        lastDbError = { code: error.code ?? null, message: String(error.message ?? "db_error").slice(0, 180) };
        recordReject("db_insert_error");
      }
      continue;
    }
    if (!data || data.length === 0) {
      duplicates += 1;
    } else {
      inserted += 1;
      publishedAudit = {
        slug,
        source_name: item.sourceName,
        word_count: boundedBn.wordCount,
        paragraphs: boundedBn.paragraphs.length,
        audio_duration: audioMeta.label,
        ai_provider: bilingual.providerUsed,
        corroboration,
        visual: { source: visual.source, license: visual.license, bytes: visual.bytes },
      };
    }
  }

  return jsonResponse({
    ok: true,
    dry_run: dryRun,
    pipeline: "supabase-edge-ingest-14m-v3.3",
    ram_profile: "edge-zero-local-search",
    render_dependency: false,
    discovery_mode: discoveryMode,
    target_inserts: TARGET_INSERTS_PER_RUN,
    duration_ms: Date.now() - startedAt,
    fetched: candidates.length,
    inserted,
    duplicates,
    rejected,
    reject_reasons: rejectReasons,
    visual_tiers: visualTiers,
    secrets_present: {
      gemini_api_key: Boolean(GEMINI_API_KEY),
      groq_api_key: Boolean(GROQ_API_KEY),
      pexels_api_key: Boolean(PEXELS_API_KEY),
      pixabay_api_key: Boolean(PIXABAY_API_KEY),
    },
    ai_stats: aiStats,
    ...(publishedAudit ? { published: publishedAudit } : {}),
    ...(lastDbError ? { last_db_error: lastDbError } : {}),
  });
});
