import { computeJaccardOverlap } from './memoryUtils.ts';

export const APPROVED_SOURCE_DOMAINS = [
  'dvidshub.net',
  'loc.gov',
  'archive.org',
  'commons.wikimedia.org',
  'en.wikinews.org',
  'pexels.com',
  'pixabay.com',
  'aljazeera.com',
  'apnews.com',
  'reuters.com',
  'gettyimages.com',
  'storyful.com',
  'news.un.org',
  'bssnews.net',
  'thedailystar.net',
  'prothomalo.com',
  'bbc.com',
];

const DEFAULT_AUTO_PUBLISH_WIRE_HOSTS = [
  'news.un.org',
  'en.wikinews.org',
  'commons.wikimedia.org',
  'loc.gov',
  'dvidshub.net',
  'archive.org',
];

const SENSITIVE_STORY_PATTERN =
  /\b(murder|killed|killing|rape|assault|ransom|hostage|kidnap|massacre|bomb|explosion|shooting|terror|militant|riot|communal|sectarian|suicide|abuse|minor|child|rohingya|refugee|migrant|election|vote|parliament|senate|defence|defense|war|airstrike|impeach|coup|protest|sanction|lawsuit|defam|arrest|indict|verdict|scandal|corrupt|pandemic|epidemic|outbreak|blasphemy|mosque|temple|church)\b|(খুন|হত্যা|ধর্ষণ|অপহরণ|মুক্তিপণ|সংঘর্ষ|দাঙ্গা|বিস্ফোরণ|আত্মহত্যা|শিশু নির্যাতন|জঙ্গি|রোহিঙ্গা|নির্বাচন|ভোট|সংসদ|বিক্ষোভ|গ্রেপ্তার|মামলা|মানহানি|দুর্নীতি|মহামারি|সাম্প্রদায়িক|ধর্মীয়)/i;

export function isAutoPublishPermittedSource(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const extra = (process.env.AUTO_PUBLISH_WIRE_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^www\./, ''))
      .filter(Boolean);
    return [...DEFAULT_AUTO_PUBLISH_WIRE_HOSTS, ...extra].some(
      (d) => host === d || host.endsWith(`.${d}`),
    );
  } catch {
    return false;
  }
}

export function isSensitiveStoryText(text: string): boolean {
  return SENSITIVE_STORY_PATTERN.test(String(text ?? ''));
}

export function isSimilarWireStory(candidate: string, existingList: string[], threshold = 0.45): boolean {
  const clean = (v: string) => String(v ?? '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const cNorm = clean(candidate);
  if (!cNorm) return false;
  for (const prev of existingList) {
    const pNorm = clean(prev);
    if (!pNorm) continue;
    if (pNorm === cNorm || pNorm.includes(cNorm.slice(0, 24)) || cNorm.includes(pNorm.slice(0, 24))) return true;
    const a = new Set(cNorm.split(' ').filter((w) => w.length >= 4));
    const b = new Set(pNorm.split(' ').filter((w) => w.length >= 4));
    if (a.size === 0 || b.size === 0) continue;
    let shared = 0;
    for (const w of a) if (b.has(w)) shared += 1;
    if (shared / Math.max(a.size, b.size) >= threshold) return true;
  }
  return false;
}

const LIGHTWEIGHT_WIRE_FEEDS: Array<{ name: string; url: string }> = [
  { name: 'UN News Global', url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml' },
  { name: 'Al Jazeera Wire', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
  { name: 'BBC World Wire', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
];

export interface RetrievedWireItem {
  title: string;
  url: string;
  sourceName: string;
  summaryText: string;
  publishedAt: string;
  relevanceScore: number;
  isApprovedSource: boolean;
  imageUrl?: string;
}

export function isApprovedNewsHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return APPROVED_SOURCE_DOMAINS.some(
      (d) => host === d || host.endsWith(`.${d}`),
    );
  } catch {
    return false;
  }
}

const JUNK_RSS_IMAGE_PATTERN =
  /(\.pdf(\?|$)|\/assets\/|favicon|avatar|placeholder|sprite|tracking|pixel|1x1|logo|icon|badge|button|banner-ad|doubleclick|googlesyndication)/i;

function isCandidateRssImageUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    if (JUNK_RSS_IMAGE_PATTERN.test(parsed.href)) return false;
    return true;
  } catch {
    return false;
  }
}

function extractRssImageUrl(itemXml: string): string | undefined {
  const candidates: string[] = [];

  const mediaContent = itemXml.match(/<media:content\b[^>]*>/gi) ?? [];
  for (const tag of mediaContent) {
    const urlMatch = tag.match(/\burl=["']([^"']+)["']/i);
    const typeMatch = tag.match(/\btype=["']([^"']+)["']/i);
    const mediumMatch = tag.match(/\bmedium=["']([^"']+)["']/i);
    const candidate = urlMatch?.[1]?.replace(/&amp;/g, '&').trim();
    if (!candidate) continue;
    const isImage =
      !typeMatch ||
      typeMatch[1].toLowerCase().startsWith('image/') ||
      mediumMatch?.[1]?.toLowerCase() === 'image';
    if (isImage) candidates.push(candidate);
  }

  const mediaThumbs = itemXml.match(/<media:thumbnail\b[^>]*>/gi) ?? [];
  for (const tag of mediaThumbs) {
    const urlMatch = tag.match(/\burl=["']([^"']+)["']/i);
    const candidate = urlMatch?.[1]?.replace(/&amp;/g, '&').trim();
    if (candidate) candidates.push(candidate);
  }

  const enclosures = itemXml.match(/<enclosure\b[^>]*>/gi) ?? [];
  for (const tag of enclosures) {
    const typeMatch = tag.match(/\btype=["']([^"']+)["']/i);
    const urlMatch = tag.match(/\burl=["']([^"']+)["']/i);
    const candidate = urlMatch?.[1]?.replace(/&amp;/g, '&').trim();
    if (candidate && (!typeMatch || typeMatch[1].toLowerCase().startsWith('image/'))) {
      candidates.push(candidate);
    }
  }

  const imgMatch = itemXml.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  if (imgMatch?.[1]) {
    candidates.push(imgMatch[1].replace(/&amp;/g, '&').trim());
  }

  return candidates.find((url) => isCandidateRssImageUrl(url));
}

export function stripHtmlToCleanText(html: string): string {
  return html
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(script|style|noscript|aside|nav|footer|header|form)[\s\S]*?<\/\1>/gi, ' ')
    .replace(
      /<(div|section|ul|ol|p)[^>]*class=["'][^"']*(related|recommended|read-?more|sidebar|newsletter|promo|most-read|trending)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi,
      ' ',
    )
    .replace(/(read\s+more|related\s+stories|recommended\s+for\s+you|আরও\s+পড়ুন|আরও\s+পড়ুন|সম্পর্কিত\s+খবর)\s*:[\s\S]*$/i, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GEO_BLEED_GROUPS: Array<{ key: string; pattern: RegExp }> = [
  { key: 'russia_moscow', pattern: /\b(russia|russian|moscow|kremlin|putin)\b|(রাশিয়া|রাশিয়া|মস্কো|ক্রেমলিন|পুতিন)/i },
  { key: 'ukraine_kyiv', pattern: /\b(ukraine|ukrainian|kyiv|zelensky)\b|(ইউক্রেন|কিয়েভ|কিয়েভ|জেলেনস্কি)/i },
  { key: 'israel_gaza', pattern: /\b(israel|israeli|gaza|hamas|tel aviv|khan younis)\b|(ইসরায়েল|ইসরায়েল|গাজা|হামাস|খান ইউনিস)/i },
  { key: 'iran_tehran', pattern: /\b(iran|iranian|tehran)\b|(ইরান|তেহরান)/i },
  { key: 'china_beijing', pattern: /\b(china|chinese|beijing)\b|(চীন|বেইজিং)/i },
  { key: 'india_delhi', pattern: /\b(india|indian|new delhi|modi)\b|(ভারত|নয়াদিল্লি|নয়াদিল্লি|মোদি)/i },
  { key: 'pakistan_islamabad', pattern: /\b(pakistan|pakistani|islamabad)\b|(পাকিস্তান|ইসলামাবাদ)/i },
  { key: 'uk_london', pattern: /\b(united kingdom|britain|british|london|westminster|\buk\b)\b|(যুক্তরাজ্য|ব্রিটেন|লন্ডন|ওয়েস্টমিনস্টার|ওয়েস্টমিনস্টার)/i },
  { key: 'us_washington', pattern: /\b(united states|american|washington|white house|pentagon|\busa?\b)\b|(যুক্তরাষ্ট্র|আমেরিকা|ওয়াশিংটন|ওয়াশিংটন|হোয়াইট হাউস|পেন্টাগন)/i },
  { key: 'japan_tokyo', pattern: /\b(japan|japanese|tokyo)\b|(জাপান|টোকিও)/i },
  { key: 'france_paris', pattern: /\b(france|french|paris|macron)\b|(ফ্রান্স|প্যারিস|ম্যাক্রোঁ)/i },
  { key: 'germany_berlin', pattern: /\b(germany|german|berlin)\b|(জার্মানি|বার্লিন)/i },
  { key: 'myanmar_rohingya', pattern: /\b(myanmar|burma|rohingya|naypyidaw)\b|(মিয়ানমার|মিয়ানমার|রোহিঙ্গা)/i },
];

export interface SingleSourceConsistencyResult {
  passed: boolean;
  bleedFlags: string[];
}

/**
 * Checks whether a rewritten Bangla draft introduces unrelated geopolitical entities
 * (e.g., stitching a Moscow court or Gaza report into a UK policy story) that do NOT
 * appear anywhere in the single primary source brief.
 */
export function checkSingleSourceConsistency(
  sourceText: string,
  draftText: string,
): SingleSourceConsistencyResult {
  const cleanSource = String(sourceText ?? '').trim();
  const cleanDraft = String(draftText ?? '').trim();
  if (!cleanSource || !cleanDraft) return { passed: true, bleedFlags: [] };

  const bleedFlags: string[] = [];
  for (const group of GEO_BLEED_GROUPS) {
    if (group.pattern.test(cleanDraft) && !group.pattern.test(cleanSource)) {
      bleedFlags.push(`ungrounded_geo:${group.key}`);
    }
  }
  return {
    passed: bleedFlags.length === 0,
    bleedFlags,
  };
}

/**
 * Picks strictly ONE verified primary wire item to prevent multi-story bleed.
 * Rejects weak lexical matches so unrelated feeds never contaminate a story.
 */
export function selectPrimaryWireItem(
  items: RetrievedWireItem[],
  minRelevance = 0.35,
): RetrievedWireItem | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  const approved = items
    .filter((item) => item.isApprovedSource && item.relevanceScore >= minRelevance)
    .sort((a, b) => b.relevanceScore - a.relevanceScore);
  return approved[0] ?? null;
}

function parseRssItems(xml: string, sourceName: string, query: string): RetrievedWireItem[] {
  const items: RetrievedWireItem[] = [];
  const itemMatches = xml.match(/<item[\s\S]*?<\/item>/gi) ?? [];
  for (const block of itemMatches.slice(0, 15)) {
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description>([\s\S]*?)<\/description>/i);
    const contentMatch = block.match(/<content:encoded>([\s\S]*?)<\/content:encoded>/i);
    const dateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);

    const title = stripHtmlToCleanText(titleMatch?.[1] ?? '');
    const url = stripHtmlToCleanText(linkMatch?.[1] ?? '');
    const rawBody = (descMatch?.[1] ?? '') || (contentMatch?.[1] ?? '');
    const summaryText = stripHtmlToCleanText(rawBody).slice(0, 1200);
    const publishedAt = stripHtmlToCleanText(dateMatch?.[1] ?? '');
    const imageUrl = extractRssImageUrl(block);
    if (!title || !url.startsWith('https://')) continue;

    const overlap = computeJaccardOverlap(query, `${title} ${summaryText}`);
    const approved = isApprovedNewsHost(url);
    const score = Number(Math.min(0.99, overlap * 1.4 + (approved ? 0.25 : 0.05)).toFixed(2));
    items.push({
      title,
      url,
      sourceName,
      summaryText,
      publishedAt,
      relevanceScore: score,
      isApprovedSource: approved,
      imageUrl,
    });
  }
  return items;
}

export async function fetchLightweightWireContext(
  topicQuery: string,
): Promise<{ items: RetrievedWireItem[]; extractorLog: string[] }> {
  const extractorLog: string[] = [];
  const allItems: RetrievedWireItem[] = [];

  await Promise.all(
    LIGHTWEIGHT_WIRE_FEEDS.map(async (feed) => {
      try {
        const res = await fetch(feed.url, {
          headers: { 'User-Agent': 'BanglarVoiceRetriever/1.0' },
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) {
          extractorLog.push(`Wire feed ${feed.name} HTTP ${res.status}`);
          return;
        }
        const xml = await res.text();
        const parsed = parseRssItems(xml, feed.name, topicQuery);
        allItems.push(...parsed);
        extractorLog.push(`Wire feed ${feed.name}: extracted ${parsed.length} clean items`);
      } catch {
        extractorLog.push(`Wire feed ${feed.name}: timeout/unreachable (skipped safely)`);
      }
    }),
  );

  const ranked = allItems
    .sort((a, b) => b.relevanceScore - a.relevanceScore)
    .slice(0, 4);

  return { items: ranked, extractorLog };
}
