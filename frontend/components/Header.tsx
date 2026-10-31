'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ThemeToggle } from './theme-toggle';
import { LanguageToggle } from './LanguageToggle';
import { BreakingMarquee } from './breaking-marquee';
import { WeatherWidget } from './weather-widget';
import { CurrencyTicker } from './currency-ticker';
import { LatestUpdate } from './latest-update';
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

function LiveBanglaClock({ locale }: { locale: Locale }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  if (!now) return null;
  const bcp47 = locale === 'en' ? 'en-US' : 'bn-BD';
  const bengaliCalendarDate = formatBanglaCalendarDate(now, locale);
  const gregorianDate = new Intl.DateTimeFormat(bcp47, {
    timeZone: 'Asia/Dhaka', calendar: 'gregory', day: 'numeric', month: 'long', year: 'numeric',
  }).format(now);
  const hijriDate = new Intl.DateTimeFormat(bcp47, {
    timeZone: 'Asia/Dhaka', calendar: 'islamic-umalqura', day: 'numeric', month: 'long', year: 'numeric',
  }).format(now);
  const time = now.toLocaleTimeString(bcp47, {
    timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit',
  });
  return (
    <time dateTime={now.toISOString()} className="inline-flex flex-wrap items-center gap-x-1.5 text-[10px] font-medium leading-relaxed text-white/85 sm:text-[11px]">
      <span>{bengaliCalendarDate}</span><span aria-hidden="true">·</span>
      <span>{gregorianDate}</span><span aria-hidden="true">·</span>
      <span>{t(locale, 'hijri_calendar')}: {hijriDate}</span><span aria-hidden="true">·</span>
      <span className="font-bold tabular-nums text-white">{time}</span>
    </time>
  );
}

export function Header({ locale = 'bn' as Locale }: { locale?: Locale }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const close = () => setMenuOpen(false);
    window.addEventListener('hashchange', close);
    return () => window.removeEventListener('hashchange', close);
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [menuOpen]);
  useEffect(() => { if (menuOpen) menuRef.current?.focus(); }, [menuOpen]);

  const navLinks = NAV_KEYS.map((n) => ({ href: n.href, label: t(locale, n.key) }));

  return (
    <>
      <div className="bg-[#172334] text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-5 gap-y-1 px-4 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <LiveBanglaClock locale={locale} />
            <span className="hidden h-3 w-px bg-white/20 sm:block" aria-hidden="true" />
            <WeatherWidget locale={locale} />
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <LatestUpdate locale={locale} />
            <div className="hidden h-3 w-px bg-white/20 lg:block" aria-hidden="true" />
            <LanguageToggle locale={locale} />
          </div>
        </div>
        <div className="border-t border-white/10 bg-[#111c2b]">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-1.5">
            <CurrencyTicker locale={locale} />
            <div className="hidden items-center gap-4 text-[10px] font-medium text-white/60 sm:flex">
              <a href="/about" className="transition-colors hover:text-white">{t(locale, 'about')}</a>
              <a href="/contact" className="transition-colors hover:text-white">{t(locale, 'contact')}</a>
            </div>
          </div>
        </div>
      </div>

      <header className="sticky top-0 z-50 border-b border-[#e8e3dc] bg-[#fffefa]/95 shadow-[0_3px_18px_rgba(25,32,42,0.06)] backdrop-blur-xl supports-[backdrop-filter]:bg-[#fffefa]/85 dark:border-white/10 dark:bg-ink/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5 md:py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button" ref={triggerRef} onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen} aria-controls="mobile-menu"
              aria-label={t(locale, menuOpen ? 'menu_close' : 'menu_open')}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#ded9d1] text-ink transition-colors hover:bg-[#f2eee8] md:hidden dark:border-white/20 dark:text-white dark:hover:bg-white/10"
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                {menuOpen ? <path d="M18 6 6 18M6 6l12 12" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
              </svg>
            </button>
            <Link href="/" className="inline-flex min-w-0 shrink-0 items-center gap-2 md:gap-3" aria-label={`Banglar Voice 24NEWS — ${t(locale, 'home')}`}>
              <Image
                src="/banglar-voice-logo.png" alt="Banglar Voice — বাংলার ভয়েস"
                width={320} height={108} priority
                className="h-[48px] w-auto object-contain sm:h-[54px] md:h-[66px]"
              />
              <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#8d1018] bg-[#a5121a] px-2 py-1.5 text-[10px] font-black uppercase leading-none tracking-[0.14em] text-white shadow-sm md:px-2.5 md:text-xs">
                24NEWS<span className="h-1.5 w-1.5 rounded-full bg-white/90" />
              </span>
            </Link>
          </div>

          <nav className="hidden items-center gap-0.5 text-[13px] font-semibold lg:flex" aria-label="Main navigation">
            {navLinks.map((l) => (
              <a key={l.href} href={l.href} className="rounded-full px-3 py-2 text-ink/75 transition-colors hover:bg-[#f1eee8] hover:text-[#a5121a] dark:text-white/80 dark:hover:bg-white/10">
                {l.label}
              </a>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <a href="/#live" className="hidden items-center gap-1.5 rounded-full border border-[#a5121a]/25 px-3 py-2 text-xs font-bold text-[#a5121a] transition-colors hover:bg-[#a5121a]/5 sm:inline-flex dark:text-red-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#a5121a]" aria-hidden="true" />
              {t(locale, 'live_tv')}
            </a>
            <a href="/#latest" className="hidden rounded-full bg-[#a5121a] px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-[#850e15] sm:inline-flex">
              {t(locale, 'latest')}
            </a>
            <a href="/login" aria-label={t(locale, 'account')} title={t(locale, 'account')} className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#ded9d1] text-ink transition-colors hover:bg-[#f2eee8] dark:border-white/20 dark:text-white dark:hover:bg-white/10">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/></svg>
            </a>
            <ThemeToggle />
          </div>
        </div>

        {menuOpen && (
          <>
            <button type="button" aria-label={t(locale, 'menu_close')} onClick={() => setMenuOpen(false)} className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm md:hidden" />
            <nav id="mobile-menu" ref={menuRef} tabIndex={-1} className="relative z-50 max-h-[calc(100dvh-56px)] overflow-y-auto border-t border-border bg-paper px-4 py-3 shadow-glass outline-none md:hidden dark:border-white/10 dark:bg-ink" aria-label="Mobile navigation">
              <ul className="space-y-1">
                {navLinks.map((l) => (
                  <li key={l.href}><a href={l.href} className="block rounded-lg px-3 py-2.5 text-[15px] font-semibold text-ink/85 hover:bg-muted dark:text-white/85 dark:hover:bg-white/10">{l.label}</a></li>
                ))}
                <li className="flex gap-3 pt-2 text-sm font-medium text-ink/70 dark:text-white/70">
                  <a href="/about" className="hover:underline">{t(locale, 'about')}</a>
                  <a href="/contact" className="hover:underline">{t(locale, 'contact')}</a>
                </li>
              </ul>
            </nav>
          </>
        )}
        <BreakingMarquee locale={locale} />
      </header>
    </>
  );
}
