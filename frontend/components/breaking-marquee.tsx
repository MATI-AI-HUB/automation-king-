'use client';

import { t, type Locale } from '@/lib/i18n';
import { useRealtimeBreaking } from '@/hooks/useRealtimeBreaking';

/** Editorial ticker with realtime article updates and localized resilient fallbacks. */
export function BreakingMarquee({ locale = 'bn' }: { locale?: Locale }) {
  const texts = useRealtimeBreaking(locale);
  const loopTexts = texts.length >= 3 ? texts : [...texts, ...texts, ...texts].slice(0, 6);

  return (
    <div className="group relative flex h-9 overflow-hidden bg-[#CC0000]">
      <div
        className="z-20 flex h-full shrink-0 items-center bg-black px-6 shadow-[6px_0_12px_rgba(0,0,0,0.4)]"
        role="status"
        aria-label={t(locale, 'breaking_badge')}
      >
        <span className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.18em] text-white">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#CC0000]" aria-hidden />
          {t(locale, 'breaking_badge')}
        </span>
      </div>
      <div
        className="relative h-full flex-1 overflow-hidden bg-[#CC0000]"
        role="region"
        aria-label={t(locale, 'marquee_aria')}
        tabIndex={0}
      >
        <p className="sr-only">{texts[0]}</p>
        <div className="absolute inset-0 flex items-center">
          <div className="marquee-track flex items-center whitespace-nowrap will-change-transform animate-[marquee_30s_linear_infinite] group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused] motion-reduce:animate-none">
            {[0, 1].map((copy) => (
              <span key={copy} className="flex items-center whitespace-nowrap text-sm font-medium text-white" aria-hidden>
                {loopTexts.map((text, index) => (
                  <span key={`${copy}-${index}`} className="flex items-center">
                    {text}
                    <span className="mx-8 h-1 w-1 shrink-0 rounded-full bg-white/60" />
                  </span>
                ))}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
