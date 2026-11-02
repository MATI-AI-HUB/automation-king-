'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { t, type Locale } from '@/lib/i18n';
import { resolveBreakingTicker } from '@/lib/breaking-ticker';

/** Live editorial ticker. Empty database results stay empty; no demo headlines are injected. */
export function BreakingMarquee({ locale = 'bn' as Locale }: { locale?: Locale }) {
  const [texts, setTexts] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let supabase: ReturnType<typeof createClient>;
    try {
      supabase = createClient();
    } catch {
      setTexts([]);
      return;
    }

    let disposed = false;
    const load = async () => {
      try {
        const result = await resolveBreakingTicker({
          activeTicker: async () => {
            const { data, error } = await supabase
              .from('breaking_ticker')
              .select('text_bn, is_active, updated_at')
              .eq('is_active', true)
              .order('updated_at', { ascending: false })
              .limit(10);
            return { data, error };
          },
          breakingArticles: async () => {
            const { data, error } = await supabase
              .from('articles')
              .select('title_bn, title_en')
              .eq('status', 'published')
              .eq('is_breaking', true)
              .order('published_at', { ascending: false })
              .limit(5);
            return { data, error };
          },
          recentArticles: async () => {
            const { data, error } = await supabase
              .from('articles')
              .select('title_bn, title_en')
              .eq('status', 'published')
              .order('published_at', { ascending: false })
              .limit(5);
            return { data, error };
          },
        }, locale);
        if (!disposed) {
          setTexts(result);
          setActiveIndex(0);
        }
      } catch {
        if (!disposed) setTexts([]);
      }
    };

    void load();
    const channel = supabase
      .channel('breaking_ticker')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'breaking_ticker' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'articles' }, load)
      .subscribe();

    return () => {
      disposed = true;
      void supabase.removeChannel(channel);
    };
  }, [locale]);

  useEffect(() => {
    if (paused || texts.length < 2) return;
    const timer = window.setInterval(() => {
      setActiveIndex((index) => (index + 1) % texts.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [paused, texts.length]);

  const next = () => {
    if (texts.length > 1) setActiveIndex((index) => (index + 1) % texts.length);
  };
  const previous = () => {
    if (texts.length > 1) setActiveIndex((index) => (index - 1 + texts.length) % texts.length);
  };
  const currentText = texts[activeIndex] || (locale === 'bn' ? 'এই মুহূর্তে কোনো ব্রেকিং সংবাদ নেই' : 'No breaking news at this time');

  return (
    <section className="bv-ticker" aria-label={t(locale, 'marquee_aria')}>
      <div className="bv-ticker__label">
        <span className="bv-ticker__dot" aria-hidden="true" />
        <strong>{t(locale, 'breaking_badge')}</strong>
      </div>
      <div className="bv-ticker__content">
        <p className="bv-ticker__visual" aria-hidden="true">{currentText}</p>
        <p className="sr-only" aria-live="polite" aria-atomic="true">{currentText}</p>
      </div>
      <div className="bv-ticker__controls">
        <button type="button" onClick={() => setPaused((value) => !value)} aria-label={paused ? (locale === 'bn' ? 'টিকার চালু করুন' : 'Resume ticker') : (locale === 'bn' ? 'টিকার থামান' : 'Pause ticker')} aria-pressed={paused}>
          {paused ? (
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7z" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" /></svg>
          )}
        </button>
        <button type="button" onClick={previous} disabled={texts.length < 2} aria-label={locale === 'bn' ? 'আগের শিরোনাম' : 'Previous headline'}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
        </button>
        <button type="button" onClick={next} disabled={texts.length < 2} aria-label={locale === 'bn' ? 'পরের শিরোনাম' : 'Next headline'}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
        </button>
      </div>
    </section>
  );
}
