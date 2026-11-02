'use client';

import { useEffect, useState } from 'react';

const THEME_COOKIE = 'bv-theme';
const THEME_MAX_AGE = 60 * 60 * 24 * 365;

function readStoredTheme(): boolean | null {
  const cookie = document.cookie
    .split('; ')
    .find((entry) => entry.startsWith(`${THEME_COOKIE}=`))
    ?.split('=')[1];
  if (cookie === 'dark') return true;
  if (cookie === 'light') return false;

  try {
    const legacyValue = localStorage.getItem(THEME_COOKIE);
    if (legacyValue === 'dark') return true;
    if (legacyValue === 'light') return false;
  } catch {
    // Cookie preferences remain available even when localStorage is blocked.
  }
  return null;
}

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const stored = readStoredTheme();
    setDark(stored ?? window.matchMedia('(prefers-color-scheme: dark)').matches);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    document.documentElement.classList.toggle('dark', dark);
    const value = dark ? 'dark' : 'light';
    document.cookie = `${THEME_COOKIE}=${value}; Path=/; Max-Age=${THEME_MAX_AGE}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
    try {
      localStorage.setItem(THEME_COOKIE, value);
    } catch {
      // The cookie is the canonical persisted preference.
    }
  }, [dark, hydrated]);

  return (
    <button
      type="button"
      onClick={() => setDark((value) => !value)}
      aria-label={dark ? 'হালকা থিম চালু করুন' : 'ডার্ক থিম চালু করুন'}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-paper text-ink transition-colors hover:bg-muted dark:border-white/20 dark:bg-transparent dark:text-white dark:hover:bg-white/10"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
        {dark ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </>
        ) : (
          <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />
        )}
      </svg>
    </button>
  );
}
