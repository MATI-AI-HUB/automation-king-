'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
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

function LiveBanglaClock({ locale }: { locale: Locale }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  if (!now) return null;
  const bcp47 = locale === 'en' ? 'en-US' : 'bn-BD';
  const bengaliDate = formatBanglaCalendarDate(now, locale);
  const gregorianDate = new Intl.DateTimeFormat(bcp47, {
    timeZone: 'Asia/Dhaka', calendar: 'gregory', day: 'numeric', month: 'long', year: 'numeric',
  }).format(now);
  const time = now.toLocaleTimeString(bcp47, {
    timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit',
  });
  return (
    <time dateTime={now.toISOString()} className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium leading-none text-white/95 sm:text-xs">
      <span>{bengaliDate}</span><span aria-hidden="true">·</span>
      <span>{gregorianDate}</span><span aria-hidden="true">·</span>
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
      <div className="bg-[#c82026] text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <LiveBanglaClock locale={locale} />
            <span className="hidden h-3 w-px bg-white/35 sm:block" aria-hidden="true" />
            <WeatherWidget locale={locale} />
          </div>
          <LanguageToggle locale={locale} />
        </div>
      </div>

      <header className="sticky top-0 z-50 border-b border-[#e8e3dc] bg-white/98 shadow-[0_2px_10px_rgba(30,24,20,0.05)] dark:border-white/10 dark:bg-ink/98">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 md:py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button" ref={triggerRef} onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen} aria-controls="mobile-menu"
              aria-label={t(locale, menuOpen ? 'menu_close' : 'menu_open')}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#ded9d1] text-[#252525] transition-colors hover:bg-[#f7f5f2] md:hidden dark:border-white/20 dark:text-white dark:hover:bg-white/10"
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                {menuOpen ? <path d="M18 6 6 18M6 6l12 12" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
              </svg>
            </button>
            <Link href="/" className="inline-flex min-w-0 shrink-0 items-center" aria-label={`Banglar Voice 24NEWS — ${t(locale, 'home')}`}>
              <Image
                src="/banglar-voice-logo.png" alt="Banglar Voice — বাংলার ভয়েস"
                width={320} height={108} priority
                className="h-[47px] w-auto object-contain sm:h-[53px] md:h-[62px]"
              />
            </Link>
          </div>

          <nav className="hidden items-center gap-0.5 text-[13px] font-semibold lg:flex" aria-label="Main navigation">
            {navLinks.map((l) => (
              <a key={l.href} href={l.href} className="rounded-full px-3 py-2 text-[#34302d]/80 transition-colors hover:bg-[#f7f5f2] hover:text-[#c82026] dark:text-white/80 dark:hover:bg-white/10">
                {l.label}
              </a>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <a href="/#live" className="hidden items-center gap-1.5 rounded-full border border-[#c82026]/30 px-3 py-1.5 text-xs font-bold text-[#c82026] transition-colors hover:bg-[#c82026]/5 sm:inline-flex dark:text-red-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c82026]" aria-hidden="true" />
              {t(locale, 'live_tv')}
            </a>
            <ThemeToggle />
          </div>
        </div>

        {menuOpen && (
          <>
            <button type="button" aria-label={t(locale, 'menu_close')} onClick={() => setMenuOpen(false)} className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm md:hidden" />
            <nav id="mobile-menu" ref={menuRef} tabIndex={-1} className="relative z-50 max-h-[calc(100dvh-56px)] overflow-y-auto border-t border-border bg-white px-4 py-3 shadow-glass outline-none md:hidden dark:border-white/10 dark:bg-ink" aria-label="Mobile navigation">
              <ul className="space-y-1">
                {navLinks.map((l) => (
                  <li key={l.href}><a href={l.href} className="block rounded-lg px-3 py-2.5 text-[15px] font-semibold text-[#292522]/85 hover:bg-[#f7f5f2] dark:text-white/85 dark:hover:bg-white/10">{l.label}</a></li>
                ))}
                <li className="flex gap-3 border-t border-[#eee9e3] pt-3 text-sm font-medium text-[#625b55] dark:border-white/10 dark:text-white/70">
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
