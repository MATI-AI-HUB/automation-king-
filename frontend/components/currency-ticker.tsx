'use client';

import { useEffect, useState } from 'react';
import type { Locale } from '@/lib/i18n';

type Rates = { usd: number; eur: number; updatedAt: number };

function digits(value: string, locale: Locale) {
  return locale === 'bn' ? value.replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : value;
}

/** Indicative daily reference rates; never presented as executable bank quotes. */
export function CurrencyTicker({ locale = 'bn' }: { locale?: Locale }) {
  const [rates, setRates] = useState<Rates | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [usdResponse, eurResponse] = await Promise.all([
          fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(7000), cache: 'no-store' }),
          fetch('https://open.er-api.com/v6/latest/EUR', { signal: AbortSignal.timeout(7000), cache: 'no-store' }),
        ]);
        if (!usdResponse.ok || !eurResponse.ok) throw new Error('fx_unavailable');
        const [usd, eur] = await Promise.all([usdResponse.json(), eurResponse.json()]) as [
          { result?: string; rates?: { BDT?: number }; time_last_update_unix?: number },
          { result?: string; rates?: { BDT?: number }; time_last_update_unix?: number },
        ];
        if (usd.result !== 'success' || eur.result !== 'success' || !usd.rates?.BDT || !eur.rates?.BDT) {
          throw new Error('fx_unavailable');
        }
        if (active) setRates({
          usd: usd.rates.BDT,
          eur: eur.rates.BDT,
          updatedAt: Math.min(usd.time_last_update_unix || Date.now() / 1000, eur.time_last_update_unix || Date.now() / 1000) * 1000,
        });
      } catch {
        // No stale or invented values: omit the ticker when the source is unavailable.
        if (active) setRates(null);
      }
    };
    void load();
    const timer = window.setInterval(load, 30 * 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  if (!rates) return null;
  const format = (value: number) => digits(value.toFixed(2), locale);
  const updated = new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-US', {
    timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit',
  }).format(new Date(rates.updatedAt));

  return (
    <div className="inline-flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] font-medium text-white/85 sm:text-[11px]" aria-label={locale === 'bn' ? 'বৈদেশিক মুদ্রার নির্দেশক বিনিময় হার' : 'Indicative foreign exchange rates'}>
      <span className="font-bold uppercase tracking-wider text-white/60">{locale === 'bn' ? 'এফএক্স' : 'FX'}</span>
      <span>USD <b className="text-white">৳{format(rates.usd)}</b></span>
      <span>EUR <b className="text-white">৳{format(rates.eur)}</b></span>
      <span className="hidden text-white/55 md:inline">{locale === 'bn' ? 'রেফারেন্স' : 'Reference'} · {updated}</span>
    </div>
  );
}
