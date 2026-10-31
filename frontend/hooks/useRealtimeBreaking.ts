'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { type Locale } from '@/lib/i18n';
import {
  dedupeTickerArticles,
  FALLBACK_TICKER_TEXT,
  localizeArticleTitles,
  reconcileBreakingArticles,
  type BreakingArticle,
  type RealtimeArticleChange,
} from '@/lib/breaking-ticker';

const BASE_ARTICLE_COLUMNS = 'id,title_bn,title_en,status,published_at';
const BREAKING_ARTICLE_COLUMNS = `${BASE_ARTICLE_COLUMNS},is_breaking`;
const FALLBACK_REFRESH_MS = 60_000;
const REFRESH_DEBOUNCE_MS = 250;
const MAX_RECONNECT_MS = 30_000;

function rowsFrom(data: unknown): BreakingArticle[] {
  return Array.isArray(data)
    ? dedupeTickerArticles(data as BreakingArticle[])
    : [];
}

/**
 * Live breaking-news headlines with deterministic latest-published fallback.
 * Realtime is primary; low-rate polling repairs missed events or disconnected clients.
 */
export function useRealtimeBreaking(locale: Locale): string[] {
  const [breakingArticles, setBreakingArticles] = useState<BreakingArticle[]>([]);
  const [fallbackArticles, setFallbackArticles] = useState<BreakingArticle[]>([]);
  const [editorialTicker, setEditorialTicker] = useState<string[]>([]);
  const breakingRef = useRef<BreakingArticle[]>([]);
  const fallbackRef = useRef<BreakingArticle[]>([]);

  useEffect(() => {
    let supabase: ReturnType<typeof createClient>;
    try {
      supabase = createClient();
    } catch {
      breakingRef.current = [];
      fallbackRef.current = [];
      setBreakingArticles([]);
      setFallbackArticles([]);
      setEditorialTicker([]);
      return;
    }

    let disposed = false;
    let inFlight = false;
    let reloadAgain = false;
    let eventRevision = 0;
    let retryAttempt = 0;
    let reconnecting = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const setBreakingRows = (rows: BreakingArticle[]) => {
      const normalized = dedupeTickerArticles(rows);
      breakingRef.current = normalized;
      setBreakingArticles(normalized);
    };

    const setFallbackRows = (rows: BreakingArticle[]) => {
      const normalized = dedupeTickerArticles(rows);
      fallbackRef.current = normalized;
      setFallbackArticles(normalized);
    };

    const load = async () => {
      if (disposed) return;
      if (inFlight) {
        reloadAgain = true;
        return;
      }

      inFlight = true;
      const requestRevision = eventRevision;
      try {
        let priorityRows: BreakingArticle[] = [];
        try {
          const { data, error } = await supabase
            .from('articles')
            .select(BREAKING_ARTICLE_COLUMNS)
            .eq('status', 'published')
            .eq('is_breaking', true)
            .order('published_at', { ascending: false })
            .limit(5);
          if (!error) priorityRows = rowsFrom(data);
        } catch {
          // A deployment may not yet have the additive is_breaking column.
        }

        if (priorityRows.length) {
          if (!disposed && requestRevision === eventRevision) {
            setBreakingRows(priorityRows);
            setFallbackRows([]);
            setEditorialTicker([]);
          }
          return;
        }

        let editorial: string[] = [];
        if (locale === 'bn') {
          try {
            const { data, error } = await supabase
              .from('breaking_ticker')
              .select('text_bn,is_active,updated_at')
              .eq('is_active', true)
              .order('updated_at', { ascending: false })
              .limit(10);
            if (!error && Array.isArray(data)) {
              editorial = [...new Set(data
                .map((row: { text_bn?: string | null }) => (row.text_bn || '').trim())
                .filter((text: string) => text && text !== FALLBACK_TICKER_TEXT.bn))].slice(0, 5);
            }
          } catch {
            // The editorial ticker relation is optional; article fallback remains available.
          }
        }

        let latestRows: BreakingArticle[] = [];
        try {
          const { data, error } = await supabase
            .from('articles')
            .select(BASE_ARTICLE_COLUMNS)
            .eq('status', 'published')
            .order('published_at', { ascending: false })
            .limit(5);
          if (!error) {
            latestRows = rowsFrom(data).map((row) => ({ ...row, is_breaking: false }));
          }
        } catch {
          // Localized static copy is the final fallback if the feed is unavailable.
        }

        if (!disposed && requestRevision === eventRevision) {
          setBreakingRows([]);
          setEditorialTicker(editorial);
          setFallbackRows(latestRows);
        }
      } catch {
        if (!disposed && requestRevision === eventRevision) {
          setBreakingRows([]);
          setEditorialTicker([]);
          setFallbackRows([]);
        }
      } finally {
        inFlight = false;
        if (reloadAgain && !disposed) {
          reloadAgain = false;
          void load();
        }
      }
    };

    const scheduleRefresh = () => {
      if (disposed) return;
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void load();
      }, REFRESH_DEBOUNCE_MS);
    };

    const handleArticleChange = (payload: RealtimeArticleChange) => {
      if (disposed || !['INSERT', 'UPDATE', 'DELETE'].includes(payload.eventType)) return;
      eventRevision += 1;
      const current = breakingRef.current.length ? breakingRef.current : fallbackRef.current;
      const next = reconcileBreakingArticles(current, payload);
      const containsBreaking = next.some((row) => row.is_breaking === true && row.status === 'published');

      if (containsBreaking) {
        setBreakingRows(next);
        setFallbackRows([]);
        setEditorialTicker([]);
      } else if (breakingRef.current.length) {
        setBreakingRows(next);
      } else {
        setFallbackRows(next);
      }

      // Re-query after each event to fill the top five and recover state transitions/deletions.
      scheduleRefresh();
    };

    const scheduleReconnect = () => {
      if (disposed || retryTimer) return;
      const delay = Math.min(1_000 * (2 ** retryAttempt), MAX_RECONNECT_MS);
      retryAttempt = Math.min(retryAttempt + 1, 5);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        reconnecting = true;
        const previous = channel;
        channel = null;
        void (async () => {
          try {
            if (previous) await supabase.removeChannel(previous);
          } catch {
            // Reconnect regardless of stale-channel cleanup errors.
          } finally {
            reconnecting = false;
            if (!disposed) connect();
          }
        })();
      }, delay);
    };

    const connect = () => {
      if (disposed) return;
      try {
        let nextChannel = supabase
          .channel(`breaking-articles-${locale}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'articles' }, handleArticleChange);
        if (locale === 'bn') {
          nextChannel = nextChannel.on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'breaking_ticker' },
            scheduleRefresh,
          );
        }
        channel = nextChannel.subscribe((status: string) => {
          if (disposed || reconnecting) return;
          if (status === 'SUBSCRIBED') {
            retryAttempt = 0;
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            scheduleReconnect();
          }
        });
      } catch {
        scheduleReconnect();
      }
    };

    breakingRef.current = [];
    fallbackRef.current = [];
    setBreakingArticles([]);
    setFallbackArticles([]);
    setEditorialTicker([]);
    void load();
    connect();
    pollTimer = setInterval(() => void load(), FALLBACK_REFRESH_MS);

    return () => {
      disposed = true;
      if (refreshTimer) clearTimeout(refreshTimer);
      if (retryTimer) clearTimeout(retryTimer);
      if (pollTimer) clearInterval(pollTimer);
      const activeChannel = channel;
      channel = null;
      if (activeChannel) void supabase.removeChannel(activeChannel).catch(() => undefined);
    };
  }, [locale]);

  return useMemo(() => {
    if (breakingArticles.length) {
      const titles = localizeArticleTitles(breakingArticles, locale);
      if (titles.length) return titles;
    }
    if (locale === 'bn' && editorialTicker.length) return editorialTicker;
    const latest = localizeArticleTitles(fallbackArticles, locale);
    return latest.length ? latest : [FALLBACK_TICKER_TEXT[locale]];
  }, [breakingArticles, editorialTicker, fallbackArticles, locale]);
}
