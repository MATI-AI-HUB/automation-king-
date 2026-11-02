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

function DhakaDateTime({ locale }: { locale: Locale }) {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!now) return <span className="bv-header__clock-placeholder" aria-hidden="true" />;

  const language = locale === 'en' ? 'en-US' : 'bn-BD';
  const date = formatBanglaCalendarDate(now, locale);
  const time = new Intl.DateTimeFormat(language, {
    timeZone: 'Asia/Dhaka',
    hour: 'numeric',
    minute: '2-digit',
  }).format(now);

  return (
    <div className="bv-header__datetime">
      <span className="bv-header__date">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2" /><path d="M7.5 3v4M16.5 3v4M3.5 9.5h17" /></svg>
        <time dateTime={now.toISOString()}>{date}</time>
      </span>
      <span className="bv-header__editorial" aria-label={locale === 'bn' ? 'সংবাদ, ভিডিও ও পডকাস্ট' : 'News, video and podcasts'}>
        {locale === 'bn' ? 'সংবাদ  •  ভিডিও  •  পডকাস্ট' : 'News  •  Video  •  Podcasts'}
      </span>
      <span className="bv-header__time">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></svg>
        <time dateTime={now.toISOString()}>{time}</time>
        <span className="bv-header__location-dot" aria-hidden="true" />
        <span>{locale === 'bn' ? 'ঢাকা' : 'Dhaka'}</span>
      </span>
    </div>
  );
}

export function Header({ locale = 'bn' as Locale }: { locale?: Locale }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const navLinks = NAV_KEYS.map((item) => ({ href: item.href, label: t(locale, item.key) }));

  useEffect(() => {
    const close = () => setMenuOpen(false);
    window.addEventListener('hashchange', close);
    window.addEventListener('popstate', close);
    return () => {
      window.removeEventListener('hashchange', close);
      window.removeEventListener('popstate', close);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = menuRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!items?.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    menuRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const closeMenu = () => {
    setMenuOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <header className="bv-header">
      <div className="bv-header__masthead">
        <div className="bv-header__brand-row">
          <button
            ref={triggerRef}
            type="button"
            className="bv-header__icon-button bv-header__menu-trigger"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            aria-controls="bv-primary-menu"
            aria-label={t(locale, menuOpen ? 'menu_close' : 'menu_open')}
          >
            {menuOpen ? (
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            )}
          </button>

          <Link href="/" className="bv-header__logo-link" aria-label={`Banglar Voice — ${t(locale, 'home')}`}>
            <Image
              src="/banglar-voice-logo.png"
              alt="Banglar Voice — বাংলার ভয়েস"
              width={1600}
              height={542}
              priority
              sizes="(max-width: 640px) 42vw, (max-width: 1024px) 34vw, 480px"
              className="bv-header__logo"
            />
          </Link>

          <div className="bv-header__actions">
            <LanguageToggle locale={locale} />
            <ThemeToggle />
            <span className="bv-header__news-pill"><span aria-hidden="true" />24NEWS</span>
          </div>
        </div>
        <div className="bv-header__mobile-news-row">
          <span className="bv-header__news-pill"><span aria-hidden="true" />24NEWS</span>
        </div>
      </div>

      <div className="bv-header__information">
        <DhakaDateTime locale={locale} />
        <div className="bv-header__weather"><WeatherWidget locale={locale} /></div>
      </div>

      {menuOpen ? (
        <>
          <button
            type="button"
            className="bv-header__scrim"
            aria-label={t(locale, 'menu_close')}
            onClick={closeMenu}
          />
          <nav
            id="bv-primary-menu"
            ref={menuRef}
            tabIndex={-1}
            className="bv-header__menu"
            aria-label={locale === 'bn' ? 'প্রধান নেভিগেশন' : 'Main navigation'}
          >
            <div className="bv-header__menu-top">
              <strong>{locale === 'bn' ? 'নেভিগেশন' : 'Navigation'}</strong>
              <button type="button" className="bv-header__menu-close" onClick={closeMenu} aria-label={t(locale, 'menu_close')}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
              </button>
            </div>
            <ul>
              {navLinks.map((item) => (
                <li key={item.href}><Link href={item.href} onClick={() => setMenuOpen(false)}>{item.label}</Link></li>
              ))}
              <li><Link href="/about" onClick={() => setMenuOpen(false)}>{t(locale, 'about')}</Link></li>
              <li><Link href="/contact" onClick={() => setMenuOpen(false)}>{t(locale, 'contact')}</Link></li>
              <li><Link href="/login" onClick={() => setMenuOpen(false)}>{t(locale, 'account')}</Link></li>
            </ul>
          </nav>
        </>
      ) : null}

      <BreakingMarquee locale={locale} />
    </header>
  );
}
