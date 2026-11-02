'use client';

import { useEffect, useState } from 'react';
import { LOCALE_COOKIE, DEFAULT_LOCALE, type Locale, isLocale } from '@/lib/i18n';

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : undefined;
}

export function LanguageToggle({ locale = DEFAULT_LOCALE }: { locale?: Locale }) {
  const [current, setCurrent] = useState<Locale>(locale);

  useEffect(() => {
    const value = readCookie(LOCALE_COOKIE);
    setCurrent(isLocale(value) ? value : locale);
  }, [locale]);

  return (
    <form action="/api/set-locale" method="POST" className="bv-header__language" aria-label={locale === 'bn' ? 'ভাষা নির্বাচন' : 'Choose language'}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" /></svg>
      <button type="submit" name="locale" value="bn" aria-label="বাংলা" aria-pressed={current === 'bn'} className={current === 'bn' ? 'is-active' : ''}>BN</button>
      <span aria-hidden="true" />
      <button type="submit" name="locale" value="en" aria-label="English" aria-pressed={current === 'en'} className={current === 'en' ? 'is-active' : ''}>EN</button>
    </form>
  );
}
