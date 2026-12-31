import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';

interface ArticleVideoSeoProps {
  titleBn: string;
  descriptionBn: string;
  youtube16x9Id?: string | null;
  publishedAt?: string | null;
  canonicalUrl?: string;
}

/**
 * Above-the-fold lite YouTube nocookie player + valid NewsArticle & VideoObject JSON-LD
 * structured data (inLanguage: "bn", thumbnailUrl, uploadDate, embedUrl).
 */
export function ArticleVideoSeo({
  titleBn,
  descriptionBn,
  youtube16x9Id,
  publishedAt,
  canonicalUrl,
}: ArticleVideoSeoProps) {
  const [playing, setPlaying] = useState(false);
  const ytId = (youtube16x9Id ?? '').trim();

  useEffect(() => {
    if (!ytId) return;
    const uploadDate = publishedAt || new Date().toISOString();
    const thumb = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
    const embedUrl = `https://www.youtube-nocookie.com/embed/${ytId}`;

    const schema = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'NewsArticle',
          headline: titleBn,
          description: descriptionBn,
          inLanguage: 'bn',
          datePublished: uploadDate,
          dateModified: uploadDate,
          mainEntityOfPage: canonicalUrl || 'https://www.banglarvoice24news.com',
          publisher: {
            '@type': 'Organization',
            name: 'Banglar Voice (বাংলার ভয়েস)',
            url: 'https://www.banglarvoice24news.com',
          },
          image: [thumb],
        },
        {
          '@type': 'VideoObject',
          name: titleBn,
          description: descriptionBn,
          inLanguage: 'bn',
          thumbnailUrl: [thumb],
          uploadDate,
          embedUrl,
          contentUrl: `https://www.youtube.com/watch?v=${ytId}`,
        },
      ],
    };

    const scriptId = `bv-video-seo-${ytId}`;
    let el = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!el) {
      el = document.createElement('script');
      el.id = scriptId;
      el.type = 'application/ld+json';
      document.head.appendChild(el);
    }
    el.textContent = JSON.stringify(schema);
    return () => {
      document.getElementById(scriptId)?.remove();
    };
  }, [ytId, titleBn, descriptionBn, publishedAt, canonicalUrl]);

  if (!ytId) return null;

  return (
    <div className="mb-5 overflow-hidden rounded-xl border border-slate-800 bg-[#0B0F19]">
      <div className="relative aspect-video w-full">
        {playing ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&rel=0&modestbranding=1`}
            title={titleBn}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            className="h-full w-full border-0"
          />
        ) : (
          <button
            type="button"
            onClick={() => setPlaying(true)}
            aria-label={`ভিডিও প্রতিবেদন চালান: ${titleBn}`}
            className="group relative h-full w-full cursor-pointer"
          >
            <img
              src={`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`}
              alt={titleBn}
              width={1280}
              height={720}
              loading="eager"
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 flex items-center justify-center bg-black/30 transition-colors group-hover:bg-black/20">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#DC2626] text-white shadow-xl">
                <Play className="ml-0.5 h-7 w-7 fill-current" aria-hidden="true" />
              </span>
            </div>
          </button>
        )}
      </div>
      <div className="flex items-center justify-between px-3 py-2 text-[11px] text-slate-300">
        <span>ভিডিও প্রতিবেদন · বাংলার ভয়েস</span>
        <span>AI কণ্ঠস্বর ও সম্পাদনা সহায়তা ব্যবহৃত</span>
      </div>
    </div>
  );
}
