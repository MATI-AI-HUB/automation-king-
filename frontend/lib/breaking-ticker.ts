import { t, type Locale } from './i18n';

export type TickerQueryResult<T> = {
  data: T[] | null;
  error?: unknown;
};

export type BreakingArticle = {
  id: string;
  title_bn?: string | null;
  title_en?: string | null;
  status?: string | null;
  is_breaking?: boolean | null;
  published_at?: string | null;
};

export type RealtimeArticleChange = {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE' | string;
  new?: Partial<BreakingArticle> | null;
  old?: Partial<BreakingArticle> | null;
};

export type BreakingTickerQueries = {
  activeTicker: () => Promise<TickerQueryResult<{ text_bn?: string | null }>>;
  breakingArticles: () => Promise<TickerQueryResult<BreakingArticle>>;
  recentArticles: () => Promise<TickerQueryResult<BreakingArticle>>;
};

export const FALLBACK_TICKER_TEXT: Record<Locale, string> = {
  bn: 'এআই অটোমেশন এর মাধ্যমে পরিচালিত বাংলার ভয়েস এর পরীক্ষামূলক সম্প্রচার চলছে।',
  en: 'Banglar Voice is running an experimental broadcast powered by AI automation.',
};

const SEEDED_DEMO_TICKER = FALLBACK_TICKER_TEXT.bn;

function publishedAtMillis(value?: string | null) {
  const time = value ? Date.parse(value) : 0;
  return Number.isFinite(time) ? time : 0;
}

/** Deduplicate by stable article ID and keep the newest 5 records in deterministic order. */
export function dedupeTickerArticles<T extends BreakingArticle>(rows: T[], limit = 5): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id.trim()) continue;
    const id = row.id.trim();
    const previous = byId.get(id);
    if (!previous || publishedAtMillis(row.published_at) >= publishedAtMillis(previous.published_at)) {
      byId.set(id, row);
    }
  }
  return [...byId.values()]
    .sort((a, b) => publishedAtMillis(b.published_at) - publishedAtMillis(a.published_at) || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, limit));
}

/**
 * Apply a Postgres Realtime row change without allowing non-published/non-breaking
 * updates to remain in the priority list. DELETE events only need the primary key.
 */
export function reconcileBreakingArticles(
  current: BreakingArticle[],
  change: RealtimeArticleChange,
): BreakingArticle[] {
  const isDelete = change.eventType === 'DELETE';
  const row = isDelete ? null : change.new;
  const id = isDelete ? change.old?.id : row?.id;
  if (typeof id !== 'string' || !id.trim()) return dedupeTickerArticles(current);

  const currentBreaking = current.filter((item) => item.is_breaking === true && item.status === 'published');
  const withoutChanged = currentBreaking.filter((item) => item.id !== id);
  if (row && row.id === id && row.is_breaking === true && row.status === 'published') {
    return dedupeTickerArticles([...withoutChanged, row as BreakingArticle]);
  }

  // Preserve an existing latest-story fallback when an unrelated non-breaking row changes.
  const currentIsBreakingList = current.some((item) => item.is_breaking === true && item.status === 'published');
  const remaining = currentIsBreakingList ? withoutChanged : current.filter((item) => item.id !== id);
  return dedupeTickerArticles(remaining);
}

export function localizeArticleTitles(rows: BreakingArticle[], locale: Locale): string[] {
  const seen = new Set<string>();
  const titles: string[] = [];
  for (const row of rows) {
    const titleBn = row.title_bn?.trim() || '';
    const titleEn = row.title_en?.trim() || '';
    let title = '';
    if (locale === 'en') {
      title = titleEn || (titleBn ? `${t(locale, 'original_bengali')}: ${titleBn}` : '');
    } else {
      title = titleBn || (titleEn ? `${t(locale, 'original_english')}: ${titleEn}` : '');
    }
    if (!title) continue;
    const key = row.id?.trim() || title.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    titles.push(title);
    if (titles.length === 5) break;
  }
  return titles;
}

/**
 * Resilient hierarchy: breaking articles → active Bengali editorial ticker → latest published.
 * The live articles schema has no trend/view score; the safe fallback is newest published.
 */
export async function resolveBreakingTicker(
  queries: BreakingTickerQueries,
  locale: Locale,
): Promise<string[]> {
  try {
    const result = await queries.breakingArticles();
    const rows = result.error ? [] : dedupeTickerArticles(result.data || []);
    const headlines = localizeArticleTitles(rows, locale);
    if (headlines.length) return headlines;
  } catch {
    // Fall through to the active editorial ticker or latest published stories.
  }

  if (locale === 'bn') {
    try {
      const result = await queries.activeTicker();
      if (!result.error) {
        const active = [...new Set((result.data || [])
          .map((row) => (row.text_bn || '').trim())
          .filter((text) => text && text !== SEEDED_DEMO_TICKER))];
        if (active.length) return active.slice(0, 5);
      }
    } catch {
      // The ticker table may be unavailable in local or partially configured environments.
    }
  }

  try {
    const result = await queries.recentArticles();
    const rows = result.error ? [] : dedupeTickerArticles(result.data || []);
    const headlines = localizeArticleTitles(rows, locale);
    if (headlines.length) return headlines;
  } catch {
    // Use localized local copy below.
  }

  return [FALLBACK_TICKER_TEXT[locale]];
}
