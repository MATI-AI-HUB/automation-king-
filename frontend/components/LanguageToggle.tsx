'use client';

import { useEffect, useState } from 'react';
import { LOCALE_COOKIE, DEFAULT_LOCALE, type Locale, isLocale } from '@/lib/i18n';

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : undefined;
}

const BTN =
  'inline-flex h-11 min-w-[44px] items-center justify-center rounded-full px-2.5 text-[13px] font-bold leading-none transition-colors';
const ON = 'bg-[#CC0000] text-white';
const OFF = 'text-ink/75 hover:bg-black/5 dark:text-white/75 dark:hover:bg-white/10';

export function LanguageToggle({ locale = DEFAULT_LOCALE }: { locale?: Locale }) {
  const [current, setCurrent] = useState<Locale>(locale);

  useEffect(() => {
    const v = readCookie(LOCALE_COOKIE);
    setCurrent(isLocale(v) ? v : locale);
  }, [locale]);

  return (
    <form
      action="/api/set-locale"
      method="POST"
      className="inline-flex h-[46px] shrink-0 items-center rounded-full border border-border bg-muted/70 dark:border-white/20 dark:bg-white/10"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        className="ml-2.5 hidden h-[18px] w-[18px] shrink-0 text-ink/60 dark:text-white/60 sm:block"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" />
      </svg>
      <button type="submit" name="locale" value="bn" lang="bn" aria-label="বাংলা" aria-pressed={current === 'bn'} className={`${BTN} ${current === 'bn' ? ON : OFF}`}>
        বাংলা
      </button>
      <button type="submit" name="locale" value="en" lang="en" aria-label="English" aria-pressed={current === 'en'} className={`${BTN} ${current === 'en' ? ON : OFF}`}>
        EN
      </button>
    </form>
  );
}
