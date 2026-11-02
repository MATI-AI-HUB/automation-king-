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
    // Cookie preference remains available when localStorage is blocked.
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
      // Cookie is the canonical persisted preference.
    }
  }, [dark, hydrated]);

  return (
    <button
      type="button"
      onClick={() => setDark((value) => !value)}
      aria-label={dark ? 'হালকা থিম চালু করুন' : 'ডার্ক থিম চালু করুন'}
      aria-pressed={dark}
      className="bv-header__icon-button bv-header__theme-button"
    >
      {dark ? (
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 14.2A8.5 8.5 0 0 1 9.8 3.2 8.7 8.7 0 1 0 20.8 14.2Z" /></svg>
      )}
    </button>
  );
}
