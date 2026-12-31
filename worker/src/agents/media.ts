import type { WorkerConfig } from "../config.js";
import { fetchWithRetry } from "../lib/http.js";

export interface MediaResult {
  url: string;
  width: number;
  height: number;
  attribution: string;
  license: string;
  source: "wikimedia" | "openverse" | "pexels" | "rss" | "brand";
}

const WIKIMEDIA_API =
  "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=10&prop=imageinfo&iiprop=url|size|extmetadata&format=json&origin=*&gsrsearch=";

const OPENVERSE_API = "https://api.openverse.org/v1/images/?page_size=12&q=";
const BRAND_FALLBACK_URL = "https://banglar-voice-studio.vercel.app/brand-fallback.svg";

const BLOCKED_EXT_RE = /\.(?:svg|pdf|djvu|tiff?|ico)(?:\?|$)/i;
const LOCALHOST_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?(?:\/|$)/i;

export function normalizeImageKey(rawUrl: string | undefined): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return trimmed.toLowerCase().split("?")[0];
  }
}

function isUsableUrl(url: string | undefined, usedKeys?: Set<string>): boolean {
  const trimmed = (url || "").trim();
  if (!trimmed || !/^https:\/\//i.test(trimmed)) return false;
  if (LOCALHOST_RE.test(trimmed) || BLOCKED_EXT_RE.test(trimmed)) return false;
  if (usedKeys && usedKeys.size > 0) {
    const key = normalizeImageKey(trimmed);
    if (key && usedKeys.has(key)) return false;
  }
  return true;
}

function searchQuery(query: string): string {
  const trimmed = query.trim().slice(0, 60);
  if (!trimmed) return "Bangladesh";
  if (/[\u0980-\u09FF]/.test(trimmed)) return `${trimmed} Bangladesh`;
  return trimmed;
}

function metaText(meta: Record<string, { value?: string }> | undefined, key: string): string {
  const v = meta?.[key]?.value;
  return typeof v === "string" ? v.trim() : "";
}

async function getJson(url: string, extraHeaders: Record<string, string> = {}): Promise<unknown | null> {
  const res = await fetchWithRetry(url, {
    headers: { Accept: "application/json", ...extraHeaders },
  });
  if (!res?.ok) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function fromWikimedia(query: string, usedKeys?: Set<string>): Promise<MediaResult | null> {
  const data = (await getJson(WIKIMEDIA_API + encodeURIComponent(query))) as {
    query?: { pages?: Record<string, {
      title?: string;
      imageinfo?: Array<{
        url?: string;
        width?: number;
        height?: number;
        extmetadata?: Record<string, { value?: string }>;
      }>;
    }> };
  } | null;
  const pages = Object.values(data?.query?.pages ?? {});
  for (const page of pages) {
    const info = page?.imageinfo?.[0];
    if (!info?.url || !isUsableUrl(info.url, usedKeys)) continue;
    if ((info.width ?? 0) < 600 || (info.height ?? 0) < 350) continue;
    const license = metaText(info.extmetadata, "LicenseShortName") || "CC BY-SA";
    if (!/^(cc0|public domain|pd\b|cc[ -]by)/i.test(license)) continue;
    const artist = metaText(info.extmetadata, "Artist") || page?.title || "Wikimedia Commons";
    return {
      url: info.url,
      width: info.width ?? 1200,
      height: info.height ?? 675,
      attribution: `Wikimedia Commons — ${artist}`,
      license,
      source: "wikimedia",
    };
  }
  return null;
}

async function fromOpenverse(query: string, usedKeys?: Set<string>): Promise<MediaResult | null> {
  const data = (await getJson(OPENVERSE_API + encodeURIComponent(query))) as {
    results?: Array<{
      url?: string;
      width?: number;
      height?: number;
      license?: string;
      creator?: string;
      attribution?: string;
    }>;
  } | null;
  for (const r of data?.results ?? []) {
    if (!r?.url || !isUsableUrl(r.url, usedKeys)) continue;
    if ((r.width ?? 1200) < 600) continue;
    const license = r.license || "unknown";
    if (!/^(cc0|pdm|by|by-sa)/i.test(license)) continue;
    const creator = r.creator || r.attribution || "Openverse";
    return {
      url: r.url,
      width: r.width ?? 1200,
      height: r.height ?? 675,
      attribution: `Openverse — ${creator} (${license})`,
      license,
      source: "openverse",
    };
  }
  return null;
}

async function fromPexels(cfg: WorkerConfig, query: string, usedKeys?: Set<string>): Promise<MediaResult | null> {
  if (!cfg.pexelsApiKey) return null;
  const data = (await getJson(
    `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&orientation=landscape&per_page=15`,
    { Authorization: cfg.pexelsApiKey },
  )) as {
    photos?: Array<{
      src?: { large2x?: string; large?: string };
      width?: number;
      height?: number;
      photographer?: string;
    }>;
  } | null;
  for (const p of data?.photos ?? []) {
    const candidateUrl = p?.src?.large2x || p?.src?.large;
    if (!candidateUrl || !isUsableUrl(candidateUrl, usedKeys)) continue;
    return {
      url: candidateUrl,
      width: p.width ?? 1200,
      height: p.height ?? 675,
      attribution: `Pexels — ${p.photographer ?? ""}`,
      license: "Pexels License",
      source: "pexels",
    };
  }
  return null;
}

export function rssThumbnail(url: string | undefined, usedKeys?: Set<string>): MediaResult | null {
  const trimmed = (url || "").trim();
  if (!isUsableUrl(trimmed, usedKeys)) return null;
  return {
    url: trimmed,
    width: 1200,
    height: 675,
    attribution: "Source RSS enclosure",
    license: "source",
    source: "rss",
  };
}

export function brandedFallback(baseUrl?: string): MediaResult {
  const origin = (baseUrl || "").trim().replace(/\/+$/, "");
  const fallbackUrl =
    origin && /^https:\/\//i.test(origin) && !LOCALHOST_RE.test(origin)
      ? `${origin}/brand-fallback.svg`
      : BRAND_FALLBACK_URL;
  return {
    url: fallbackUrl,
    width: 1200,
    height: 675,
    attribution: "বাংলার ভয়েস",
    license: "brand",
    source: "brand",
  };
}

export async function fetchMedia(
  cfg: WorkerConfig,
  query: string,
  usedKeys?: Set<string>,
): Promise<MediaResult | null> {
  const q = searchQuery(query);
  return (
    (await fromWikimedia(q, usedKeys)) ??
    (await fromOpenverse(q, usedKeys)) ??
    (await fromPexels(cfg, q, usedKeys))
  );
}

export async function resolvePipelineMedia(
  cfg: WorkerConfig,
  query: string,
  sourceImageUrl?: string,
  options: { licenceAllowsReuse?: boolean; keywords?: string; usedImageKeys?: Set<string> } = {},
): Promise<MediaResult> {
  const used = options.usedImageKeys;
  if (options.licenceAllowsReuse) {
    const fromSource = rssThumbnail(sourceImageUrl, used);
    if (fromSource) return fromSource;
  }
  const pexelsQuery = options.keywords?.trim() || query;
  const pexels = await fromPexels(cfg, searchQuery(pexelsQuery), used);
  if (pexels) return pexels;
  const commons = await fromWikimedia(searchQuery(pexelsQuery), used);
  if (commons) return commons;
  const openverse = await fromOpenverse(searchQuery(pexelsQuery), used);
  if (openverse) return openverse;
  return brandedFallback(cfg.bvBaseUrl);
}

export function isRepresentationalMedia(media: MediaResult): boolean {
  return media.source === "pexels" || media.source === "brand";
}

export function isFallbackMedia(media: MediaResult): boolean {
  return media.source === "brand";
}
