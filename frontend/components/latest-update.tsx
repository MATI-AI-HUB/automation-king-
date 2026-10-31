'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { timeAgoBn } from '@/lib/bn-date';
import type { Locale } from '@/lib/i18n';

/** Shows the age of the newest published story, refreshed on publication events. */
export function LatestUpdate({ locale = 'bn' }: { locale?: Locale }) {
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let active = true;
    let client: ReturnType<typeof createClient>;
    try { client = createClient(); } catch { return; }
    const load = async () => {
      const { data } = await client.from('articles')
        .select('published_at')
        .eq('status', 'published')
        .not('published_at', 'is', null)
        .order('published_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (active && data?.published_at) setPublishedAt(data.published_at);
    };
    void load();
    const channel = client.channel('header-latest-publication')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'articles' }, load)
      .subscribe();
    const poll = window.setInterval(load, 120_000);
    const clock = window.setInterval(() => setNow(Date.now()), 60_000);
    setNow(Date.now());
    return () => {
      active = false;
      window.clearInterval(poll);
      window.clearInterval(clock);
      void client.removeChannel(channel);
    };
  }, []);

  if (!publishedAt) return null;
  const ago = timeAgoBn(publishedAt);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[10px] font-medium text-white/75 sm:text-[11px]" title={new Date(publishedAt).toLocaleString()}>
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" aria-hidden="true" />
      {locale === 'bn' ? 'সর্বশেষ প্রকাশ' : 'Latest published'} · {locale === 'bn' ? ago : new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-Math.max(0, Math.floor((now - new Date(publishedAt).getTime()) / 60000)), 'minute')}
    </span>
  );
}
