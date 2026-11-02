'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ThemeToggle } from './theme-toggle';
import { LanguageToggle } from './LanguageToggle';
import { BreakingMarquee } from './breaking-marquee';
import { WeatherWidget } from './weather-widget';
import { t, type Locale } from '@/lib/i18n';
import { formatBanglaCalendarDate } from '@/lib/bn-date';

const NAV_KEYS = [
  { href: '/#latest', key: 'latest' as const },
  { href: '/category/politics', key: 'politics' as const },
  { href: '/category/economy', key: 'economy' as const },
  { href: '/category/international', key: 'international' as const },
  { href: '/epaper', key: 'epaper' as const },
  { href: '/search', key: 'search_placeholder' as const },
  { href: '/download', key: 'app' as const },
];

const FOCUSABLE = 'a[href],button:not([disabled])';

function LiveBanglaClock({ locale }: { locale: Locale }) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const bcp47 = locale === 'en' ? 'en-US' : 'bn-BD';
  const dateStr = now ? formatBanglaCalendarDate(now, locale) : '';
  const timeStr = now
    ? now.toLocaleTimeString(bcp47, { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' })
    : '';

  return (
    <div className="mx-auto grid min-h-[44px] w-full max-w-[1200px] grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 px-3 py-1.5 text-[13px] font-medium text-ink/85 dark:text-white/85 sm:px-4 md:min-h-[52px] md:grid-cols-[1fr_auto_1fr] md:text-base">
      <span className="col-start-1 row-start-1 inline-flex min-h-[24px] items-center gap-1.5">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 opacity-70" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
        <time dateTime={now ? now.toISOString() : undefined}>{dateStr}</time>
      </span>
      <span className="col-start-2 row-start-1 inline-flex min-h-[24px] items-center gap-1.5 md:col-start-3 md:justify-self-end">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 opacity-70" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
        <span>{timeStr}</span>
        <span className="font-semibold text-[#CC0000]" aria-hidden="true">•</span>
        <span>{locale === 'bn' ? 'ঢাকা' : 'Dhaka'}</span>
      </span>
      <span className="col-span-2 col-start-1 row-start-2 text-center text-ink/60 dark:text-white/60 md:col-span-1 md:col-start-2 md:row-start-1">
        {locale === 'bn' ? 'সংবাদ • ভিডিও • পডকাস্ট' : 'News • Video • Podcast'}
      </span>
    </div>
  );
}

export function Header({ locale = 'bn' as Locale }: { locale?: Locale }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  useEffect(() => {
    window.addEventListener('hashchange', closeMenu);
    return () => window.removeEventListener('hashchange', closeMenu);
  }, [closeMenu]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const items = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!items || items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panelRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  useEffect(() => {
    if (menuOpen) {
      wasOpen.current = true;
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      panelRef.current?.focus();
      return () => {
        document.body.style.overflow = prev;
      };
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      triggerRef.current?.focus();
    }
  }, [menuOpen]);

  const navLinks = NAV_KEYS.map((n) => ({ href: n.href, label: t(locale, n.key) }));
  const moreLinks = [
    { href: '/#live', label: t(locale, 'live_tv') },
    { href: '/login', label: t(locale, 'account') },
    { href: '/about', label: t(locale, 'about') },
    { href: '/contact', label: t(locale, 'contact') },
  ];
  const linkCls =
    'flex min-h-[44px] items-center rounded-lg px-3 text-[15px] font-semibold text-ink/85 hover:bg-muted dark:text-white/85 dark:hover:bg-white/10';

  return (
    <>
      <header className="border-b border-border/80 bg-paper text-ink dark:border-white/10 dark:bg-ink dark:text-white">
        {/* Row 1 — masthead (mobile: controls row + centered wordmark row) */}
        <div className="mx-auto grid w-full max-w-[1200px] grid-cols-[auto_1fr_auto] items-center gap-x-2 px-3 pt-3 sm:px-4 md:grid-cols-[auto_auto_1fr_auto] md:gap-x-4 md:py-3 lg:py-5">
          <button
            type="button"
            ref={triggerRef}
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={t(locale, menuOpen ? 'menu_close' : 'menu_open')}
            className="col-start-1 row-start-1 inline-flex h-11 w-11 shrink-0 items-center justify-center self-start rounded-full border border-border text-ink transition-colors hover:bg-muted dark:border-white/20 dark:text-white dark:hover:bg-white/10 md:h-12 md:w-12 md:self-center"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {menuOpen ? <path d="M18 6 6 18M6 6l12 12" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>

          <Link
            href="/"
            tabIndex={-1}
            aria-hidden="true"
            className="col-start-2 row-start-1 inline-flex h-11 w-11 shrink-0 items-center justify-center self-start justify-self-start rounded-full bg-[#CC0000] md:h-14 md:w-14 md:self-center lg:h-20 lg:w-20"
          >
            <svg viewBox="0 0 24 24" fill="none" className="h-[48%] w-[48%] text-white" aria-hidden="true">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" fill="currentColor" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <line x1="12" y1="19" x2="12" y2="23" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <line x1="8" y1="23" x2="16" y2="23" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </Link>

          <div className="col-start-3 row-start-1 flex flex-col items-end gap-1.5 md:col-start-4 md:flex-row md:items-center md:gap-3">
            <div className="flex items-center gap-1.5 md:gap-3">
              <LanguageToggle locale={locale} />
              <ThemeToggle />
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#CC0000] px-3 py-1 text-[11px] font-black uppercase tracking-wide text-white md:px-5 md:py-2.5 md:text-base">
              <span className="h-1.5 w-1.5 rounded-full bg-white/90 motion-safe:animate-pulse" aria-hidden="true" />
              24NEWS
            </span>
          </div>

          <Link
            href="/"
            aria-label={`Banglar Voice 24NEWS — ${t(locale, 'home')}`}
            className="col-span-3 col-start-1 row-start-2 mt-1 flex min-w-0 flex-col items-center pb-2 md:col-span-1 md:col-start-3 md:row-start-1 md:mt-0 md:items-start md:pb-0"
          >
            <span className="text-[11px] font-bold leading-none tracking-[0.3em] text-ink/70 dark:text-white/70 md:text-[13px] md:tracking-[0.42em]">
              BANGLAR VOICE
            </span>
            <span className="mt-1 text-[length:clamp(2.25rem,13vw,3.5rem)] font-bold leading-[1.3] text-[#CC0000] md:text-[44px] lg:text-[64px]">
              বাংলার ভয়েস
            </span>
          </Link>
        </div>

        {/* Row 2 — date / tagline / Dhaka time */}
        <div className="border-t border-border/60 dark:border-white/10">
          <LiveBanglaClock locale={locale} />
        </div>

        {/* Row 3 — breaking ticker (unchanged) */}
        <BreakingMarquee locale={locale} />
      </header>

      {menuOpen && (
        <div className="fixed inset-0 z-[70]">
          <button
            type="button"
            tabIndex={-1}
            aria-label={t(locale, 'menu_close')}
            onClick={closeMenu}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
          />
          <div
            id="mobile-menu"
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={locale === 'bn' ? 'মেনু' : 'Menu'}
            tabIndex={-1}
            className="absolute inset-y-0 left-0 flex w-[min(86vw,360px)] flex-col overflow-y-auto bg-paper p-4 text-ink shadow-xl outline-none dark:bg-ink dark:text-white"
          >
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={closeMenu}
                aria-label={t(locale, 'menu_close')}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-border dark:border-white/20"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <nav aria-label="Main navigation">
              <ul className="space-y-1">
                {navLinks.map((l) => (
                  <li key={l.href}>
                    <a href={l.href} onClick={closeMenu} className={linkCls}>{l.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
            <ul className="mt-4 space-y-1 border-t border-border pt-4 dark:border-white/10">
              {moreLinks.map((l) => (
                <li key={l.href}>
                  <a href={l.href} onClick={closeMenu} className={linkCls}>{l.label}</a>
                </li>
              ))}
            </ul>
            <div className="mt-4 border-t border-border pt-4 text-sm text-ink/80 dark:border-white/10 dark:text-white/80">
              <WeatherWidget locale={locale} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
