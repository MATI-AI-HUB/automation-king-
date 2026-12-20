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
