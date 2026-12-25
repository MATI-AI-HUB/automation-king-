// Banglar Voice — Decoupled 14-Minute Article Ingestion Edge Function
// Strict quality gates: 300-500 Bangla words, HTTP 200 image/* >= 8 KB,
// Asia/Dhaka (BDT) timestamp, ON CONFLICT (source_url) DO NOTHING, is_demo=false.
// Zero dependency on banglar-voice-api.onrender.com (strictly decoupled from video rendering).

import { createClient } from "npm:@supabase/supabase-js@2";
import { XMLParser } from "npm:fast-xml-parser@4";

const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const INGEST_TOKEN = Deno.env.get("NEWSROOM_INGEST_KEY") ?? "";

const MIN_WORDS = 300;
const MAX_WORDS = 500;
const MIN_IMAGE_BYTES = 8 * 1024;
const MAX_ITEMS_PER_SOURCE = 4;

const RSS_SOURCES = [
  { name: "প্রথম আলো", url: "https://www.prothomalo.com/feed", category: "national" },
  { name: "বিডিনিউজ২৪", url: "https://bangla.bdnews24.com/rss.xml", category: "national" },
  { name: "ঢাকা পোস্ট", url: "https://www.dhakapost.com/rss.xml", category: "national" },
  { name: "BBC News World", url: "https://feeds.bbci.co.uk/news/world/rss.xml", category: "international" },
] as const;

type CandidateItem = {
  title: string;
  sourceUrl: string;
  summaryText: string;
  imageUrl: string | null;
  publishedAtUtc: string;
  sourceName: string;
  category: string;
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
  const altKey = (req.headers.get("x-ingest-key") ?? "").trim();
  const presented = bearer || altKey;
  if (!presented) return false;
  if (SERVICE_ROLE && constantTimeEqual(presented, SERVICE_ROLE)) return true;
  if (INGEST_TOKEN && constantTimeEqual(presented, INGEST_TOKEN)) return true;
  return false;
}

function isSafePublicHttpsUrl(raw: string): boolean {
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
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function canonicalSourceUrl(raw: string): string {
  try {
    const url = new URL(raw.trim());
    url.hash = "";
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"]) {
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
      if (url && isSafePublicHttpsUrl(url) && (!mime || mime.startsWith("image/"))) {
        return url;
      }
    }
  }
  const html = asText(raw["content:encoded"]) || asText(raw.description);
  const match = html.match(/<img[^>]+src=["'](https:\/\/[^"']+)["']/i);
  if (match?.[1] && isSafePublicHttpsUrl(match[1])) {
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

  // Trim cleanly at sentence boundary inside [MIN_WORDS, MAX_WORDS]
  const sentences = cleaned.split(/(?<=[।!?])\s+/);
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
  // Fallback hard cap at MAX_WORDS words when source lacks punctuation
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

async function verifyEditorialImage(url: string | null): Promise<{ ok: boolean; bytes: number; contentType: string }> {
  if (!url || !isSafePublicHttpsUrl(url)) {
    return { ok: false, bytes: 0, contentType: "" };
  }
  try {
    const head = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
    });
    const headType = (head.headers.get("content-type") ?? "").toLowerCase();
    const headLen = Number.parseInt(head.headers.get("content-length") ?? "0", 10);
    if (head.ok && headType.startsWith("image/") && headLen >= MIN_IMAGE_BYTES) {
      return { ok: true, bytes: headLen, contentType: headType };
    }
  } catch {
    // Some CDNs reject HEAD; verify via GET below
  }

  try {
    const get = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    if (!get.ok) return { ok: false, bytes: 0, contentType: "" };
    const ct = (get.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.startsWith("image/")) return { ok: false, bytes: 0, contentType: ct };
    const buf = await get.arrayBuffer();
    if (buf.byteLength < MIN_IMAGE_BYTES) {
      return { ok: false, bytes: buf.byteLength, contentType: ct };
    }
    return { ok: true, bytes: buf.byteLength, contentType: ct };
  } catch {
    return { ok: false, bytes: 0, contentType: "" };
  }
}

async function fetchRssCandidates(): Promise<CandidateItem[]> {
  const parser = new XMLParser({ ignoreAttributes: false, trimValues: true });
  const results = await Promise.all(
    RSS_SOURCES.map(async (source): Promise<CandidateItem[]> => {
      try {
        const res = await fetch(source.url, {
          headers: {
            "User-Agent": "BanglarVoiceIngest/2.0",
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

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const startedAt = Date.now();
  const candidates = await fetchRssCandidates();
  let inserted = 0;
  let duplicates = 0;
  let rejected = 0;
  const rejectReasons: Record<string, number> = {};

  const recordReject = (reason: string) => {
    rejected += 1;
    rejectReasons[reason] = (rejectReasons[reason] ?? 0) + 1;
  };

  const seenUrls = new Set<string>();
  for (const item of candidates) {
    if (seenUrls.has(item.sourceUrl)) continue;
    seenUrls.add(item.sourceUrl);

    // Check word bounds on cleaned single-source text (300-500 words)
    const bounded = enforceWordBounds(item.summaryText);
    if (!bounded.ok) {
      recordReject("under_300_words");
      continue;
    }

    // Verify image returns HTTP 200, image/*, >= 8 KB
    const imgCheck = await verifyEditorialImage(item.imageUrl);
    if (!imgCheck.ok || !item.imageUrl) {
      recordReject("invalid_or_small_image");
      continue;
    }

    const publishedAtBdt = formatBdtTimestamp(item.publishedAtUtc);
    const slug = makeSlug(item.title, item.sourceUrl);
    const excerpt = bounded.text.slice(0, 220);

    const { data, error } = await supabase
      .from("articles")
      .upsert(
        {
          id: slug,
          slug,
          tenant_id: "banglarvoice-main",
          title_bn: item.title,
          headline_bn: item.title,
          content_bn: bounded.text,
          deck_bn: excerpt,
          body_paragraphs_json: [bounded.text],
          category: item.category,
          image_url: item.imageUrl,
          source_name: item.sourceName,
          source_url: item.sourceUrl,
          word_count: bounded.wordCount,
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
    pipeline: "supabase-edge-ingest-14m",
    render_dependency: false,
    duration_ms: Date.now() - startedAt,
    fetched: candidates.length,
    inserted,
    duplicates,
    rejected,
    reject_reasons: rejectReasons,
  });
});
