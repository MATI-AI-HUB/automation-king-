import { describe, expect, it, vi } from 'vitest';
import {
  dedupeTickerArticles,
  FALLBACK_TICKER_TEXT,
  localizeArticleTitles,
  reconcileBreakingArticles,
  resolveBreakingTicker,
  type BreakingArticle,
} from '../lib/breaking-ticker';

const unused = () => vi.fn(async () => ({ data: [], error: null }));
const article = (overrides: Partial<BreakingArticle> = {}): BreakingArticle => ({
  id: 'article-1',
  title_bn: 'শিরোনাম',
  title_en: 'Headline',
  status: 'published',
  is_breaking: true,
  published_at: '2026-10-31T10:00:00Z',
  ...overrides,
});

describe('resolveBreakingTicker', () => {
  it('uses published is_breaking articles before editorial ticker text', async () => {
    const activeTicker = vi.fn(async () => ({ data: [{ text_bn: 'সম্পাদকীয় টিকার' }], error: null }));
    const result = await resolveBreakingTicker({
      activeTicker,
      breakingArticles: async () => ({ data: [article()], error: null }),
      recentArticles: unused(),
    }, 'bn');

    expect(result).toEqual(['শিরোনাম']);
    expect(activeTicker).not.toHaveBeenCalled();
  });

  it('uses active Bengali editorial ticker text after the breaking list is empty and omits seeded demo copy', async () => {
    const recentArticles = unused();
    const result = await resolveBreakingTicker({
      activeTicker: async () => ({
        data: [
          { text_bn: FALLBACK_TICKER_TEXT.bn },
          { text_bn: 'ঢাকায় নতুন সংবাদ সম্মেলন শুরু হয়েছে' },
        ],
        error: null,
      }),
      breakingArticles: async () => ({ data: [], error: null }),
      recentArticles,
    }, 'bn');

    expect(result).toEqual(['ঢাকায় নতুন সংবাদ সম্মেলন শুরু হয়েছে']);
    expect(recentArticles).not.toHaveBeenCalled();
  });

  it('falls back to the latest five published stories when no priority/editorial ticker is available', async () => {
    const recent = Array.from({ length: 7 }, (_, index) => article({
      id: `article-${index}`,
      title_en: `Latest ${index}`,
      is_breaking: false,
      published_at: `2026-10-${String(31 - index).padStart(2, '0')}T10:00:00Z`,
    }));
    const recentArticles = vi.fn(async () => ({ data: recent, error: null }));
    const activeTicker = vi.fn(async () => ({ data: [], error: null }));
    const result = await resolveBreakingTicker({
      activeTicker,
      breakingArticles: async () => ({ data: [], error: null }),
      recentArticles,
    }, 'en');

    expect(result).toEqual(['Latest 0', 'Latest 1', 'Latest 2', 'Latest 3', 'Latest 4']);
    expect(activeTicker).not.toHaveBeenCalled();
    expect(recentArticles).toHaveBeenCalledOnce();
  });

  it('continues to recent stories if the breaking query fails', async () => {
    const recentArticles = vi.fn(async () => ({
      data: [article({ id: 'latest', title_en: 'Latest Story', is_breaking: false })],
      error: null,
    }));
    const result = await resolveBreakingTicker({
      activeTicker: unused(),
      breakingArticles: async () => ({ data: null, error: new Error('column unavailable') }),
      recentArticles,
    }, 'en');

    expect(result).toEqual(['Latest Story']);
    expect(recentArticles).toHaveBeenCalledOnce();
  });

  it('labels the original language instead of silently substituting a missing translation', async () => {
    const result = await resolveBreakingTicker({
      activeTicker: unused(),
      breakingArticles: async () => ({
        data: [article({ title_bn: null, title_en: 'English-only headline' })],
        error: null,
      }),
      recentArticles: unused(),
    }, 'bn');
    expect(result).toEqual(['মূল ইংরেজি: English-only headline']);
  });

  it('uses localized static copy when all data sources fail', async () => {
    const fail = async () => { throw new Error('offline'); };
    const result = await resolveBreakingTicker({
      activeTicker: fail,
      breakingArticles: fail,
      recentArticles: fail,
    }, 'en');
    expect(result).toEqual([FALLBACK_TICKER_TEXT.en]);
  });
});

describe('breaking article identity and Realtime reconciliation', () => {
  it('deduplicates rows by article id and orders them newest first', () => {
    const rows = dedupeTickerArticles([
      article({ id: 'older', published_at: '2026-10-30T10:00:00Z' }),
      article({ id: 'newer', published_at: '2026-10-31T10:00:00Z' }),
      article({ id: 'older', title_en: 'Updated duplicate', published_at: '2026-10-30T11:00:00Z' }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['newer', 'older']);
    expect(rows[1].title_en).toBe('Updated duplicate');
  });

  it('promotes an INSERT into the breaking set without retaining latest-story fallbacks', () => {
    const latest = article({ id: 'latest', is_breaking: false, title_en: 'Recent story' });
    const change = {
      eventType: 'INSERT',
      new: article({ id: 'urgent', title_en: 'Urgent', published_at: '2026-10-31T12:00:00Z' }),
    } as const;
    const rows = reconcileBreakingArticles([latest], change);
    expect(rows.map((row) => row.id)).toEqual(['urgent']);
  });

  it('updates an existing row by id rather than adding a duplicate', () => {
    const existing = article();
    const updated = article({ title_en: 'Updated headline', published_at: '2026-10-31T11:00:00Z' });
    const rows = reconcileBreakingArticles([existing], { eventType: 'UPDATE', new: updated });
    expect(rows).toHaveLength(1);
    expect(rows[0].title_en).toBe('Updated headline');
  });

  it('removes an article when it is no longer published or breaking', () => {
    const rows = reconcileBreakingArticles([article()], {
      eventType: 'UPDATE',
      new: article({ is_breaking: false }),
    });
    expect(rows).toEqual([]);
  });

  it('removes DELETE events using only the old primary key', () => {
    const rows = reconcileBreakingArticles([article()], {
      eventType: 'DELETE',
      old: { id: 'article-1' },
    });
    expect(rows).toEqual([]);
  });

  it('preserves other breaking articles when an unrelated non-breaking article changes', () => {
    const current = [article({ id: 'keep' })];
    const rows = reconcileBreakingArticles(current, {
      eventType: 'UPDATE',
      new: article({ id: 'unrelated', is_breaking: false }),
    });
    expect(rows.map((row) => row.id)).toEqual(['keep']);
  });

  it('uses an explicit original-language label for English-only articles in Bengali mode', () => {
    expect(localizeArticleTitles([article({ title_bn: '', title_en: 'English only' })], 'bn'))
      .toEqual(['মূল ইংরেজি: English only']);
  });
});
