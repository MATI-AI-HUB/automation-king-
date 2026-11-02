import type { Locale } from './i18n';

export type TickerQueryResult<T> = {
  data: T[] | null;
  error?: unknown;
};

export type BreakingTickerQueries = {
  activeTicker: () => Promise<TickerQueryResult<{ text_bn?: string | null }>>;
  breakingArticles: () => Promise<TickerQueryResult<{ title_bn?: string | null; title_en?: string | null }>>;
  recentArticles: () => Promise<TickerQueryResult<{ title_bn?: string | null; title_en?: string | null }>>;
};

function localizedArticleTitles(
  rows: Array<{ title_bn?: string | null; title_en?: string | null }>,
  locale: Locale,
): string[] {
  return rows
    .map((row) => locale === 'en' ? (row.title_en || row.title_bn || '') : (row.title_bn || row.title_en || ''))
    .map((title) => title.trim())
    .filter(Boolean);
}

/** Editorial hierarchy: active ticker → published breaking articles → recent published articles → empty. */
export async function resolveBreakingTicker(
  queries: BreakingTickerQueries,
  locale: Locale,
): Promise<string[]> {
  if (locale === 'bn') {
    try {
      const result = await queries.activeTicker();
      if (!result.error) {
        const active = (result.data || [])
          .map((row) => (row.text_bn || '').trim())
          .filter(Boolean);
        if (active.length) return active;
      }
    } catch {
      // Continue to article-backed content.
    }
  }

  try {
    const result = await queries.breakingArticles();
    const headlines = result.error ? [] : localizedArticleTitles(result.data || [], locale);
    if (headlines.length) return headlines.slice(0, 5);
  } catch {
    // Continue to published-article fallback.
  }

  try {
    const result = await queries.recentArticles();
    const headlines = result.error ? [] : localizedArticleTitles(result.data || [], locale);
    if (headlines.length) return headlines.slice(0, 5);
  } catch {
    // Empty state is preferable to invented editorial copy.
  }

  return [];
}
