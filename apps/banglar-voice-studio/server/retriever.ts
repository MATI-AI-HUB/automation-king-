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

export function stripHtmlToCleanText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItems(xml: string, sourceName: string, query: string): RetrievedWireItem[] {
  const items: RetrievedWireItem[] = [];
  const itemMatches = xml.match(/<item[\s\S]*?<\/item>/gi) ?? [];
  for (const block of itemMatches.slice(0, 15)) {
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description>([\s\S]*?)<\/description>/i);
    const dateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);

    const title = stripHtmlToCleanText(titleMatch?.[1] ?? '');
    const url = stripHtmlToCleanText(linkMatch?.[1] ?? '');
    const summaryText = stripHtmlToCleanText(descMatch?.[1] ?? '').slice(0, 360);
    const publishedAt = stripHtmlToCleanText(dateMatch?.[1] ?? '');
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
