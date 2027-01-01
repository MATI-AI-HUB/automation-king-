import { useState } from 'react';
import { Play, Tv } from 'lucide-react';

export interface BroadcastBulletinItem {
  id: string;
  slotKey: string;
  titleBn: string;
  youtube16x9Id?: string | null;
  youtube9x16Id?: string | null;
  publishedAt?: string | null;
  isLiveNow?: boolean;
  youtubeBroadcastStatus?: 'upcoming' | 'live' | 'ended_vod' | null;
  vodUrl?: string | null;
}

interface VideoBulletinStripProps {
  items: BroadcastBulletinItem[];
  lang?: 'bn' | 'en';
}

/**
 * Zero-CLS, PageSpeed-safe (>95 mobile) YouTube nocookie lite-embed strip.
 * Loads static thumbnail until clicked, preventing eager iframe JS overhead.
 */
export function VideoBulletinStrip({ items, lang = 'bn' }: VideoBulletinStripProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const valid = items.filter((it) => it.youtube16x9Id || it.youtube9x16Id).slice(0, 4);
  if (!valid.length) return null;

  return (
    <section
      aria-label={lang === 'en' ? 'Latest Video Bulletins' : 'সর্বশেষ ভিডিও বুলেটিন'}
      className="mb-6 rounded-xl border border-slate-800 bg-[#0B0F19] p-4 text-[#F8FAFC]"
    >
      <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2">
        <div className="flex items-center gap-2">
          <span className="inline-block h-4 w-1 rounded-full bg-[#DC2626]" aria-hidden="true" />
          <Tv className="h-4 w-4 text-[#DC2626]" aria-hidden="true" />
          <h2 className="text-sm font-bold tracking-wide">
            {lang === 'en' ? 'Broadcast Bulletins' : 'বাংলার ভয়েস ভিডিও বুলেটিন'}
          </h2>
        </div>
        <span className="text-[11px] font-medium text-slate-400">1080p HD · HQ Studio</span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {valid.map((item) => {
          const ytId = item.youtube16x9Id || item.youtube9x16Id || '';
          const isVertical = !item.youtube16x9Id && Boolean(item.youtube9x16Id);
          const isPlaying = activeId === `${item.id}:${ytId}`;
          const thumb = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;

          return (
            <article key={item.id} className="group flex flex-col gap-2">
              <div
                className={`relative w-full overflow-hidden rounded-lg bg-[#111827] ${
                  isVertical ? 'aspect-[9/16] max-h-64 mx-auto' : 'aspect-video'
                }`}
              >
                {isPlaying ? (
                  <iframe
                    src={`https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&rel=0&modestbranding=1`}
                    title={item.titleBn}
                    loading="lazy"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    className="h-full w-full border-0"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveId(`${item.id}:${ytId}`)}
                    aria-label={`${lang === 'en' ? 'Play video' : 'ভিডিও চালান'}: ${item.titleBn}`}
                    className="relative h-full w-full cursor-pointer text-left"
                  >
                    <img
                      src={thumb}
                      alt={item.titleBn}
                      width={480}
                      height={270}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/30 transition-colors group-hover:bg-black/20">
                      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#DC2626] text-white shadow-lg">
                        <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
                      </span>
                    </div>
                    <span
                      className={`absolute left-2 top-2 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#F8FAFC] ${
                        item.isLiveNow ? 'bg-[#DC2626]' : 'bg-[#0B0F19]/85'
                      }`}
                    >
                      {item.isLiveNow
                        ? 'LIVE NOW'
                        : item.youtubeBroadcastStatus === 'ended_vod'
                          ? 'VOD ARCHIVE'
                          : isVertical
                            ? '9:16 REEL'
                            : '16:9 HD'}
                    </span>
                  </button>
                )}
              </div>
              <p className="line-clamp-2 text-xs font-semibold leading-snug text-slate-100">
                {item.titleBn}
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
