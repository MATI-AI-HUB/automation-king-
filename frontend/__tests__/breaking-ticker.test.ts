import { describe, expect, it, vi } from 'vitest';
import { resolveBreakingTicker } from '../lib/breaking-ticker';

const empty = () => vi.fn(async () => ({ data: [], error: null }));

describe('resolveBreakingTicker', () => {
  it('uses active editorial ticker text first', async () => {
    const breakingArticles = empty();
    const recentArticles = empty();
    const result = await resolveBreakingTicker({
      activeTicker: async () => ({ data: [{ text_bn: 'ঢাকায় নতুন সংবাদ সম্মেলন শুরু হয়েছে' }], error: null }),
      breakingArticles,
      recentArticles,
    }, 'bn');

    expect(result).toEqual(['ঢাকায় নতুন সংবাদ সম্মেলন শুরু হয়েছে']);
    expect(breakingArticles).not.toHaveBeenCalled();
    expect(recentArticles).not.toHaveBeenCalled();
  });

  it('falls back to published breaking articles and chooses English headlines', async () => {
    const activeTicker = vi.fn(async () => ({ data: [{ text_bn: 'শুধু বাংলা টিকার' }], error: null }));
    const result = await resolveBreakingTicker({
      activeTicker,
      breakingArticles: async () => ({
        data: [
          { title_bn: 'শিরোনাম এক', title_en: 'Headline One' },
          { title_bn: 'শিরোনাম দুই', title_en: null },
        ],
        error: null,
      }),
      recentArticles: empty(),
    }, 'en');

    expect(result).toEqual(['Headline One', 'শিরোনাম দুই']);
    expect(activeTicker).not.toHaveBeenCalled();
  });

  it('uses recent published stories only when no breaking stories exist', async () => {
    const recentArticles = vi.fn(async () => ({ data: [{ title_bn: 'সর্বশেষ সংবাদ', title_en: 'Latest Story' }], error: null }));
    const result = await resolveBreakingTicker({
      activeTicker: async () => ({ data: [], error: null }),
      breakingArticles: async () => ({ data: [], error: null }),
      recentArticles,
    }, 'en');

    expect(result).toEqual(['Latest Story']);
    expect(recentArticles).toHaveBeenCalledOnce();
  });

  it('returns an empty list when all sources fail or contain no published stories', async () => {
    const fail = async () => { throw new Error('offline'); };
    const result = await resolveBreakingTicker({
      activeTicker: fail,
      breakingArticles: fail,
      recentArticles: fail,
    }, 'en');
    expect(result).toEqual([]);
  });

  it('does not invent a headline when every source is empty', async () => {
    const result = await resolveBreakingTicker({
      activeTicker: async () => ({ data: [], error: null }),
      breakingArticles: async () => ({ data: [], error: null }),
      recentArticles: async () => ({ data: [], error: null }),
    }, 'bn');
    expect(result).toEqual([]);
  });
});
