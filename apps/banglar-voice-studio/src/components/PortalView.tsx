import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Headphones,
  Image as ImageIcon,
  Monitor,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';
import type { BroadcastPackageRecord } from '../../server/types';
import {
  type NewsArticle,
  type NewsCategory,
} from '../data/newsroomData';

interface PortalViewProps {
  livePackages: BroadcastPackageRecord[];
  publicArticles?: NewsArticle[];
  publicMode?: boolean;
  lang?: 'bn' | 'en';
  activeArticleSlug?: string | null;
  onNavigateArticle?: (article: NewsArticle | null) => void;
  activeAudioId: string | null;
  isAudioPlaying: boolean;
  breakingOverride?: boolean;
  freezeActive?: boolean;
  onPlayArticle: (article: NewsArticle) => void;
  onOpenInStudio: (article: NewsArticle) => void;
}

const BENGALI_CHAR_RE = /[\u0980-\u09FF]/;
const JUNK_IMAGE_URL_RE =
  /(?:\.(?:pdf|djvu|svg|tif|tiff)(?:\?|$|\/)|soton[-_ ]?watson|narcotics[_ ]and[_ ]u\.?s\.?[_ ]policy|coat[_ ]of[_ ]arms|blank[_ ]map|locator[_ ]map|flag[_ ]of[_ ]|signature[_ ]of)/i;

const FOREIGN_SOURCE_RE =
  /(bbc|guardian|hindu|france\s*24|\bdw\b|\bnpr\b|al\s*jazeera|reuters|associated\s*press|\bap\b|cnn|nytimes|new york times|washington post)/i;

const BANGLADESH_LOCAL_RE =
  /(বাংলাদেশ|ঢাকা|চট্টগ্রাম|সিলেট|রাজশাহী|খুলনা|বরিশাল|রংপুর|ময়মনসিংহ|ময়মনসিংহ|মেট্রোরেল|পদ্মা সেতু|শেখ হাসিনা|অন্তর্বর্তীকালীন সরকার)/;

const FOREIGN_TOPIC_RE =
  /(ট্রাম্প|ইউক্রেন|পাকিস্তান|সিঙ্গাপুর|বোটসোয়ানা|অ্যান্ডি বার্নহাম|স্কটল্যান্ড|ইসরায়েল|ইসরায়েল|গাজা|যুক্তরাষ্ট্র|ফ্র্যাঙ্কি ভ্যালি|তালিবান|তালেবান|ইরান|রাশিয়া|রাশিয়া|চীন|জাপান|ব্রিটেন|যুক্তরাজ্য|ফ্রান্স|জার্মানি|ইউরোপ|আফ্রিকা)/;

const CATEGORY_LABEL_BN: Record<string, string> = {
  all: 'সব',
  national: 'জাতীয়',
  bangladesh: 'বাংলাদেশ',
  international: 'আন্তর্জাতিক',
  world: 'বিশ্ব',
  tech: 'প্রযুক্তি',
  technology: 'প্রযুক্তি',
  economy: 'অর্থনীতি',
  business: 'বাণিজ্য',
  climate: 'জলবায়ু',
  politics: 'রাজনীতি',
  sports: 'খেলাধুলা',
  sport: 'খেলাধুলা',
  science: 'বিজ্ঞান',
  health: 'স্বাস্থ্য',
  entertainment: 'বিনোদন',
  opinion: 'মতামত',
};

const CATEGORY_LABEL_EN: Record<string, string> = {
  all: 'All',
  সব: 'All',
  national: 'National',
  জাতীয়: 'National',
  bangladesh: 'Bangladesh',
  বাংলাদেশ: 'Bangladesh',
  international: 'International',
  আন্তর্জাতিক: 'International',
  world: 'World',
  বিশ্ব: 'World',
  tech: 'Tech',
  technology: 'Tech',
  প্রযুক্তি: 'Tech',
  economy: 'Economy',
  অর্থনীতি: 'Economy',
  business: 'Business',
  বাণিজ্য: 'Business',
  climate: 'Climate',
  জলবায়ু: 'Climate',
  politics: 'Politics',
  রাজনীতি: 'Politics',
  sports: 'Sports',
  sport: 'Sports',
  খেলাধুলা: 'Sports',
  science: 'Science',
  বিজ্ঞান: 'Science',
  health: 'Health',
  স্বাস্থ্য: 'Health',
  entertainment: 'Culture',
  বিনোদন: 'Culture',
  opinion: 'Opinion',
  মতামত: 'Opinion',
};

const FILTER_CATEGORIES = [
  'সব',
  'বাংলাদেশ',
  'আন্তর্জাতিক',
  'জাতীয়',
  'অর্থনীতি',
  'বাণিজ্য',
  'প্রযুক্তি',
  'বিজ্ঞান',
  'স্বাস্থ্য',
  'রাজনীতি',
  'খেলাধুলা',
  'জলবায়ু',
] as const;

function resolveCategoryBn(rawCategory: string, sourceName = '', headline = ''): string {
  const cleaned = String(rawCategory || '').trim();
  const lower = cleaned.toLowerCase();
  const isGenericNational = !cleaned || lower === 'national' || cleaned === 'জাতীয়';
  if (isGenericNational && !BANGLADESH_LOCAL_RE.test(headline)) {
    if (FOREIGN_SOURCE_RE.test(sourceName) || FOREIGN_TOPIC_RE.test(headline)) {
      return 'আন্তর্জাতিক';
    }
  }
  if (/science/i.test(sourceName) && isGenericNational) return 'বিজ্ঞান';
  if (/tech/i.test(sourceName) && isGenericNational) return 'প্রযুক্তি';
  if (/health/i.test(sourceName) && isGenericNational) return 'স্বাস্থ্য';
  if (!cleaned) return 'বাংলাদেশ';
  if (BENGALI_CHAR_RE.test(cleaned)) return cleaned;
  return CATEGORY_LABEL_BN[lower] ?? 'আন্তর্জাতিক';
}

function displayCategory(categoryBn: string, lang: 'bn' | 'en'): string {
  if (lang === 'bn') return categoryBn;
  return CATEGORY_LABEL_EN[categoryBn] ?? CATEGORY_LABEL_EN[categoryBn.toLowerCase()] ?? categoryBn;
}

function formatPublishTimestamp(article: NewsArticle, lang: 'bn' | 'en'): string {
  const rawIso = String(article.publishedAt || '').trim();
  if (rawIso) {
    const ms = Date.parse(rawIso);
    if (Number.isFinite(ms) && ms > 0) {
      const diffMin = Math.floor((Date.now() - ms) / 60000);
      const locale = lang === 'en' ? 'en-GB' : 'bn-BD';
      let exact = '';
      try {
        const dt = new Date(ms);
        const datePart = new Intl.DateTimeFormat(locale, {
          timeZone: 'Asia/Dhaka',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }).format(dt);
        const timePart = new Intl.DateTimeFormat(locale, {
          timeZone: 'Asia/Dhaka',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(dt);
        exact = `${datePart}, ${timePart} BST`;
      } catch {
        exact = `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
      }
      if (diffMin >= 0 && diffMin < 60) {
        const rel =
          lang === 'en'
            ? `${Math.max(1, diffMin)}m ago`
            : `${new Intl.NumberFormat('bn-BD').format(Math.max(1, diffMin))} মিনিট আগে`;
        return `${rel} · ${exact}`;
      }
      if (diffMin >= 60 && diffMin < 24 * 60) {
        const hrs = Math.floor(diffMin / 60);
        const rel =
          lang === 'en'
            ? `${hrs}h ago`
            : `${new Intl.NumberFormat('bn-BD').format(hrs)} ঘণ্টা আগে`;
        return `${rel} · ${exact}`;
      }
      return exact;
    }
  }
  const existing = String(article.publishedLabel || '').trim();
  if (existing) return existing;
  return lang === 'en' ? 'Published · Dhaka Desk' : 'সদ্য প্রকাশিত · ঢাকা ডেস্ক';
}

function stripRawCreditLeak(text: string): string {
  return String(text || '')
    .replace(/\(\s*Image\s+credit:[^)]*\)?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isBrokenImageUrl(url: string): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed) return true;
  if (/\/api\/brand-card(?:\?|$|\/)/i.test(trimmed)) return true;
  if (JUNK_IMAGE_URL_RE.test(trimmed)) return true;
  return false;
}

function EditorialFallbackCard({
  category,
  headline,
  sourceName,
  compact = false,
}: {
  category: string;
  headline: string;
  sourceName: string;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[#0A1628] via-[#10203A] to-[#08111F] p-2">
        <span className="h-0.5 w-6 bg-[#D4AF37]" aria-hidden="true" />
        <span className="font-bangla text-[11px] font-semibold leading-tight text-slate-100">
          {category}
        </span>
      </div>
    );
  }
  return (
    <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[#0A1628] via-[#10203A] to-[#08111F] p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2 border-b border-white/15 pb-2">
        <span className="font-bangla text-[11px] font-bold tracking-wide text-[#D4AF37]">
          {category}
        </span>
        <span className="font-bangla text-[10px] font-medium text-slate-300">
          বাংলার ভয়েস ডেস্ক
        </span>
      </div>
      <p className="font-editorial line-clamp-3 text-sm font-bold leading-snug text-white sm:text-base">
        {headline}
      </p>
      <div className="flex items-center justify-between border-t border-white/10 pt-2">
        <span className="font-bangla truncate text-[10px] text-slate-300">
          সূত্র: {sourceName || 'বাংলার ভয়েস'}
        </span>
        <span className="h-0.5 w-8 shrink-0 bg-[#D4AF37]" aria-hidden="true" />
      </div>
    </div>
  );
}

function packageToPortalArticle(pkg: BroadcastPackageRecord): NewsArticle {
  const bodyParas = pkg.contract.editorial_article.rewritten_body_bn
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const firstSrc = pkg.contract.editorial_article.sources[0];
  const firstVisual = pkg.contract.visual_assets[0];
  const durSec = Math.max(40, Math.round(pkg.audioDurationSec || 42));
  const mins = Math.floor(durSec / 60);
  const secs = durSec % 60;
  const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  const durLabel = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`.replace(
    /\d/g,
    (d) => bnDigits[Number(d)],
  );

  return {
    id: pkg.id,
    slug: pkg.contract.pipeline_meta.slug ?? pkg.id,
    category: (pkg.contract.pipeline_meta.category as NewsCategory) ?? 'বাংলাদেশ',
    headline: pkg.contract.editorial_article.headline_bn,
    deck: bodyParas[0] ?? pkg.contract.broadcast_script.normalized_tts_script_bn,
    bodyParagraphs:
      bodyParas.length > 0
        ? bodyParas
        : [pkg.contract.broadcast_script.normalized_tts_script_bn],
    imageUrl: pkg.cardImageUrl,
    imageAlt: pkg.contract.editorial_article.headline_bn,
    captionBn: firstVisual?.mandatory_screen_label_bn
      ? `${firstVisual.mandatory_screen_label_bn} · স্বয়ংক্রিয়ভাবে যাচাইকৃত সংবাদ চিত্র`
      : 'স্বয়ংক্রিয়ভাবে যাচাইকৃত সংবাদ চিত্র',
    photoCredit: firstVisual?.tasl_credit ?? 'বাংলার ভয়েস ডেস্ক',
    aspectRatio: '16:9',
    imageWidth: 1280,
    imageHeight: 720,
    publishedLabel: `BDT ${pkg.contract.pipeline_meta.publish_slot_bdt.slice(11, 16)} · স্বয়ংক্রিয় বুলেটিন`,
    readMinutes: '২ মিনিট পড়া',
    audioDurationSec: durSec,
    audioDurationLabel: durLabel,
    anchorScriptBn: pkg.contract.broadcast_script.normalized_tts_script_bn,
    sourceName: firstSrc?.name ?? 'বাংলার ভয়েস ডেস্ক',
    sourceUrl: firstSrc?.url ?? 'https://banglar-voice-api.onrender.com',
    isBreaking: pkg.contract.render_directives.accent_color === '#D9232E',
    audioUrl: pkg.audioUrl,
    screenLabelBn: firstVisual?.mandatory_screen_label_bn ?? null,
  };
}

export function PortalView({
  livePackages,
  publicArticles,
  publicMode = false,
  lang = 'bn',
  activeArticleSlug = null,
  onNavigateArticle,
  activeAudioId,
  isAudioPlaying,
  breakingOverride = true,
  freezeActive = false,
  onPlayArticle,
  onOpenInStudio,
}: PortalViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>('সব');
  const [viewportMode, setViewportMode] = useState<'desktop' | 'mobile'>('desktop');
  const [readingArticle, setReadingArticle] = useState<NewsArticle | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  useEffect(() => {
    if (!readingArticle) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReadingArticle(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [readingArticle]);

  const liveMastheadDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'bn-BD', {
        timeZone: 'Asia/Dhaka',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date());
    } catch {
      return lang === 'en' ? 'Dhaka Edition' : 'ঢাকা সংস্করণ';
    }
  }, [lang]);

  const combinedArticles = useMemo(() => {
    const liveArticles = livePackages.map(packageToPortalArticle);
    const baseArticles = publicArticles ?? [];
    const seen = new Set(liveArticles.map((a) => a.id));
    const merged = [...liveArticles, ...baseArticles.filter((a) => !seen.has(a.id))];
    return merged
      .filter((a) => BENGALI_CHAR_RE.test(String(a.headline || '')))
      .map((a) => {
        const cleanHeadline = stripRawCreditLeak(a.headline);
        const categoryBn = resolveCategoryBn(a.category, a.sourceName || '', cleanHeadline);
        return {
          ...a,
          category: categoryBn,
          headline: cleanHeadline,
          deck: stripRawCreditLeak(a.deck),
          bodyParagraphs: Array.isArray(a.bodyParagraphs)
            ? a.bodyParagraphs.map(stripRawCreditLeak).filter(Boolean)
            : [],
          imageUrl: isBrokenImageUrl(a.imageUrl) ? '' : a.imageUrl,
        };
      });
  }, [livePackages, publicArticles]);

  const permalinkArticle = useMemo(() => {
    if (!activeArticleSlug) return null;
    return (
      combinedArticles.find(
        (a) => a.slug === activeArticleSlug || a.id === activeArticleSlug,
      ) ?? null
    );
  }, [activeArticleSlug, combinedArticles]);

  const openArticle = (article: NewsArticle) => {
    if (onNavigateArticle) {
      onNavigateArticle(article);
    } else {
      setReadingArticle(article);
    }
  };

  const handleCopyPermalink = async (article: NewsArticle) => {
    const baseOrigin =
      typeof window !== 'undefined' && window.location.origin.startsWith('https://')
        ? window.location.origin
        : 'https://banglar-voice-api.onrender.com';
    const url = `${baseOrigin}/news/${encodeURIComponent(article.slug)}`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: article.headline,
          text: article.deck,
          url,
        });
        setCopiedSlug(article.slug);
        setTimeout(() => setCopiedSlug(null), 2500);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
    } catch {
      // Ignore restricted clipboard contexts cleanly
    }
    setCopiedSlug(article.slug);
    setTimeout(() => setCopiedSlug(null), 2500);
  };

  const leadArticle =
    combinedArticles.find((a) => Array.isArray(a.bodyParagraphs) && a.bodyParagraphs.length > 0) ??
    combinedArticles[0];
  const remainingArticles = combinedArticles.filter((a) => a.id !== leadArticle?.id);
  const breakingArticle =
    remainingArticles.find((a) => a.isBreaking && a.bodyParagraphs.length > 0) ??
    combinedArticles.find((a) => a.isBreaking) ??
    leadArticle;
  const briefingRail = remainingArticles.slice(0, 4);
  const filteredArchive =
    selectedCategory === 'সব'
      ? remainingArticles
      : combinedArticles.filter((a) => a.category === selectedCategory);

  const isMobilePreview = viewportMode === 'mobile';

  const markImageFailed = (id: string) => {
    setFailedImages((prev) => ({ ...prev, [id]: true }));
  };

  if (permalinkArticle) {
    const relatedStories = combinedArticles
      .filter((a) => a.id !== permalinkArticle.id)
      .slice(0, 3);

    return (
      <div data-surface="reader" className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-y-2 border-[var(--nyt-border-strong)] py-3">
          <button
            type="button"
            onClick={() => onNavigateArticle?.(null)}
            className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] px-3 py-1.5 text-xs font-semibold text-[var(--nyt-ink-primary)] hover:border-[var(--nyt-border-strong)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{lang === 'en' ? 'Back to Home' : 'প্রচ্ছদে ফিরুন'}</span>
          </button>

          <div className="font-bangla flex flex-wrap items-center gap-2 text-xs text-[var(--nyt-ink-secondary)]">
            <span>{liveMastheadDate}</span>
            <span aria-hidden="true">·</span>
            <span>{lang === 'en' ? 'Dhaka, Bangladesh' : 'ঢাকা, বাংলাদেশ'}</span>
          </div>
        </div>

        <article className="mx-auto max-w-3xl space-y-6">
          <div className="space-y-3 border-b border-[var(--nyt-border)] pb-5">
            <div className="font-bangla flex flex-wrap items-center gap-x-2 text-xs text-[var(--nyt-ink-secondary)]">
              <span className="font-bold text-[var(--nyt-signal-red-ink)]">
                {displayCategory(permalinkArticle.category, lang)}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatPublishTimestamp(permalinkArticle, lang)}</span>
              <span aria-hidden="true">·</span>
              <span>{permalinkArticle.readMinutes}</span>
            </div>

            <h1 className="font-editorial text-3xl font-bold leading-[1.25] text-[var(--nyt-ink-primary)] sm:text-4xl">
              {permalinkArticle.headline}
            </h1>

            <p className="font-bangla editorial-prose text-base text-[var(--nyt-ink-primary)] sm:text-lg">
              {permalinkArticle.deck}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => onPlayArticle(permalinkArticle)}
                className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)]"
              >
                <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {lang === 'en'
                    ? `Listen Audio (${permalinkArticle.audioDurationLabel})`
                    : `অডিও বুলেটিন শুনুন (${permalinkArticle.audioDurationLabel})`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleCopyPermalink(permalinkArticle)}
                className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-4 py-2 text-xs font-semibold text-[var(--nyt-ink-primary)] hover:border-[var(--nyt-border-strong)]"
              >
                {copiedSlug === permalinkArticle.slug ? (
                  <Check className="h-3.5 w-3.5 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
                ) : (
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {copiedSlug === permalinkArticle.slug
                    ? lang === 'en'
                      ? 'Link copied'
                      : 'প্রতিবেদন লিংক কপি হয়েছে'
                    : lang === 'en'
                      ? 'Share / Copy link'
                      : 'লিংক কপি করুন'}
                </span>
              </button>
            </div>
          </div>

          {permalinkArticle.imageUrl && !failedImages[permalinkArticle.id] ? (
            <figure>
              <div className="aspect-video w-full overflow-hidden border border-[var(--nyt-border)] bg-[var(--nyt-canvas)]">
                <img
                  src={permalinkArticle.imageUrl}
                  alt={permalinkArticle.imageAlt}
                  width={permalinkArticle.imageWidth}
                  height={permalinkArticle.imageHeight}
                  referrerPolicy="no-referrer"
                  onError={() => markImageFailed(permalinkArticle.id)}
                  className="nyt-photojournalism h-full w-full object-cover"
                />
              </div>
              <figcaption className="mt-2 space-y-1">
                <p className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
                  {permalinkArticle.captionBn}
                </p>
                <span className="font-bangla nyt-credit-line block">
                  {permalinkArticle.photoCredit}
                </span>
              </figcaption>
            </figure>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-[#D4AF37] bg-[var(--nyt-well)] px-4 py-3 text-xs text-[var(--nyt-ink-secondary)]">
              <span className="font-bangla font-semibold text-[var(--nyt-ink-primary)]">
                {lang === 'en' ? 'Banglar Voice Editorial Desk' : 'বাংলার ভয়েস ডেস্ক'}
              </span>
              <span className="font-bangla">
                {lang === 'en' ? 'Source:' : 'সূত্র:'} {permalinkArticle.sourceName}
              </span>
            </div>
          )}

          <div className="font-bangla editorial-prose space-y-5 text-base leading-relaxed text-[var(--nyt-ink-primary)] sm:text-[17px]">
            {permalinkArticle.bodyParagraphs.length > 0 ? (
              permalinkArticle.bodyParagraphs.map((para, idx) => (
                <p key={idx}>{para}</p>
              ))
            ) : (
              <p className="text-sm text-[var(--nyt-ink-secondary)]">
                {lang === 'en'
                  ? 'Full report details are being finalized. Visit the verified source link below.'
                  : 'এই প্রতিবেদনের পূর্ণাঙ্গ বিবরণ এখনো প্রক্রিয়াধীন রয়েছে। মূল উৎস লিংকে গিয়ে বিস্তারিত পড়তে পারেন।'}
              </p>
            )}
          </div>

          <div className="border-t border-[var(--nyt-border)] pt-4 text-xs">
            <a
              href={permalinkArticle.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="font-bangla inline-flex min-h-[40px] items-center gap-1.5 font-semibold text-[var(--nyt-editorial-blue-ink)] hover:underline"
            >
              <span>
                {lang === 'en' ? 'Verified source:' : 'যাচাইকৃত মূল সূত্র:'} {permalinkArticle.sourceName}
              </span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </article>

        {relatedStories.length > 0 && (
          <section
            aria-label={lang === 'en' ? 'More reports' : 'আরও প্রতিবেদন'}
            className="border-t-2 border-[var(--nyt-border-strong)] pt-6"
          >
            <h2 className="font-bangla mb-4 text-lg font-bold text-[var(--nyt-ink-primary)]">
              {lang === 'en' ? 'More Verified Reports' : 'আরও যাচাইকৃত সংবাদ'}
            </h2>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              {relatedStories.map((rel) => (
                <article
                  key={rel.id}
                  className="border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-4"
                >
                  <div className="font-bangla flex flex-wrap items-center gap-x-2 text-xs text-[var(--nyt-ink-secondary)]">
                    <span className="font-semibold text-[var(--nyt-editorial-blue-ink)]">
                      {displayCategory(rel.category, lang)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatPublishTimestamp(rel, lang)}</span>
                  </div>
                  <h3 className="font-editorial mt-1.5 text-base font-bold text-[var(--nyt-ink-primary)]">
                    <button
                      type="button"
                      onClick={() => openArticle(rel)}
                      className="text-left hover:text-[var(--nyt-editorial-blue-ink)]"
                    >
                      {rel.headline}
                    </button>
                  </h3>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  if (!leadArticle) {
    return (
      <div
        data-surface="reader"
        className="border-y-2 border-[var(--nyt-border-strong)] py-10 text-center"
      >
        <h1 className="font-editorial text-xl font-bold text-[var(--nyt-ink-primary)]">
          যাচাইকৃত সংবাদ এখনো উপলব্ধ নয়
        </h1>
        <p className="font-bangla mt-2 text-sm text-[var(--nyt-ink-secondary)]">
          নতুন প্রতিবেদন প্রকাশিত হলে এখানে দেখানো হবে।
        </p>
      </div>
    );
  }

  return (
    <div data-surface="reader" className="space-y-6">
      {/* Editorial Edition Masthead Strip (2px structural anchor rule) */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-y-2 border-[var(--nyt-border-strong)] py-3">
        <div className="font-bangla flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--nyt-ink-secondary)]">
          <span className="font-semibold text-[var(--nyt-ink-primary)]">
            {lang === 'en' ? 'Latest Edition' : 'সর্বশেষ সংস্করণ'}
          </span>
          <span aria-hidden="true">·</span>
          <span data-testid="live-masthead-date">{liveMastheadDate}</span>
          <span aria-hidden="true">·</span>
          <span>{lang === 'en' ? 'Dhaka, Bangladesh' : 'ঢাকা, বাংলাদেশ'}</span>
        </div>

        {publicMode ? (
          <span className="font-bangla text-xs font-medium text-[var(--nyt-ink-secondary)]">
            {lang === 'en'
              ? `${combinedArticles.length} Verified Reports`
              : `${new Intl.NumberFormat('bn-BD').format(combinedArticles.length)}টি যাচাইকৃত প্রতিবেদন`}
          </span>
        ) : (
          <div
            role="group"
            aria-label="ভিউপোর্ট প্রিভিউ মোড"
            className="hidden items-center gap-1 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-1 md:inline-flex"
          >
            <button
              type="button"
              onClick={() => setViewportMode('desktop')}
              aria-pressed={viewportMode === 'desktop'}
              className={`inline-flex min-h-[36px] items-center gap-2 rounded-sm px-4 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                viewportMode === 'desktop'
                  ? 'bg-[var(--nyt-ink-primary)] font-semibold text-[var(--nyt-canvas)]'
                  : 'text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Desktop 1440px</span>
            </button>
            <button
              type="button"
              onClick={() => setViewportMode('mobile')}
              aria-pressed={viewportMode === 'mobile'}
              className={`inline-flex min-h-[36px] items-center gap-2 rounded-sm px-4 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                viewportMode === 'mobile'
                  ? 'bg-[var(--nyt-ink-primary)] font-semibold text-[var(--nyt-canvas)]'
                  : 'text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Mobile 360px</span>
            </button>
          </div>
        )}
      </div>

      {/* Portal Canvas Frame */}
      <div
        className={
          isMobilePreview && !publicMode
            ? 'mx-auto w-[360px] overflow-hidden border border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)] p-4'
            : 'w-full'
        }
      >
        {/* Breaking News Wire Strip (Responds deterministically to Admin Kill-Switches) */}
        <div
          data-testid="reader-breaking-banner"
          data-breaking-state={freezeActive ? 'frozen' : breakingOverride ? 'breaking' : 'normal'}
          className="mb-6 flex items-center gap-4 border border-[var(--nyt-border)] bg-[var(--nyt-well)] px-4 py-2"
        >
          <span
            className={`font-bangla shrink-0 text-xs font-bold tracking-wide ${
              freezeActive || breakingOverride
                ? 'text-[var(--nyt-signal-red-ink)]'
                : 'text-[var(--nyt-editorial-blue-ink)]'
            }`}
          >
            {freezeActive
              ? lang === 'en'
                ? 'Paused'
                : 'সম্প্রচার স্থগিত'
              : breakingOverride
                ? lang === 'en'
                  ? 'Breaking'
                  : 'ব্রেকিং'
                : lang === 'en'
                  ? 'Top Story'
                  : 'শিরোনাম'}
          </span>
          <span className="h-4 w-px shrink-0 bg-[var(--nyt-border)]" aria-hidden="true" />
          <button
            type="button"
            onClick={() => openArticle(breakingArticle)}
            className="font-bangla min-w-0 flex-1 py-1 text-left text-sm font-medium text-[var(--nyt-ink-primary)] transition-colors hover:text-[var(--nyt-editorial-blue-ink)]"
          >
            {breakingArticle.headline}
          </button>
        </div>

        {/* Asymmetric Editorial Lead Grid (1px column divider + 2px top rules) */}
        <section
          aria-label="প্রধান সংবাদ"
          className={
            isMobilePreview
              ? 'space-y-6'
              : 'grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start'
          }
        >
          {/* Dominant Lead Story (Cols 1-7 on Desktop) */}
          <article
            className={
              isMobilePreview
                ? 'space-y-4 border-b border-[var(--nyt-border)] pb-6'
                : 'border-t-2 border-[var(--nyt-border-strong)] pt-4 lg:col-span-7 lg:border-r lg:border-r-[var(--nyt-border)] lg:pr-8'
            }
          >
            <figure className="w-full">
              <div className="relative aspect-video w-full overflow-hidden border border-[var(--nyt-border)] bg-[var(--nyt-canvas)]">
                {leadArticle.imageUrl && !failedImages[leadArticle.id] ? (
                  <img
                    src={leadArticle.imageUrl}
                    alt={leadArticle.imageAlt}
                    width={leadArticle.imageWidth}
                    height={leadArticle.imageHeight}
                    referrerPolicy="no-referrer"
                    onError={() => markImageFailed(leadArticle.id)}
                    className="nyt-photojournalism h-full w-full object-cover transition-transform duration-500 hover:scale-[1.02]"
                  />
                ) : (
                  <EditorialFallbackCard
                    category={leadArticle.category}
                    headline={leadArticle.headline}
                    sourceName={leadArticle.sourceName}
                  />
                )}
              </div>
              <figcaption className="mt-2 space-y-1">
                <p className="font-bangla text-xs leading-snug text-[var(--nyt-ink-secondary)]">
                  {leadArticle.captionBn}
                </p>
                <span className="font-bangla nyt-credit-line block">
                  {leadArticle.photoCredit}
                </span>
              </figcaption>
            </figure>

            <div className="mt-4 space-y-4">
              <div className="font-bangla flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--nyt-ink-secondary)]">
                <span className="font-semibold text-[var(--nyt-signal-red-ink)]">
                  {displayCategory(leadArticle.category, lang)}
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatPublishTimestamp(leadArticle, lang)}</span>
                <span aria-hidden="true">·</span>
                <span>{leadArticle.readMinutes}</span>
              </div>

              <h1 className="font-editorial text-2xl font-bold leading-[1.28] text-[var(--nyt-ink-primary)] sm:text-3xl">
                <button
                  type="button"
                  onClick={() => openArticle(leadArticle)}
                  className="text-left transition-colors hover:text-[var(--nyt-editorial-blue-ink)]"
                >
                  {leadArticle.headline}
                </button>
              </h1>

              <p className="font-bangla editorial-prose text-[15px] text-[var(--nyt-ink-primary)]">
                {leadArticle.deck}
              </p>

              <div className="flex flex-wrap items-center gap-4 border-t border-[var(--nyt-border)] pt-4">
                <button
                  type="button"
                  onClick={() => onPlayArticle(leadArticle)}
                  className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
                >
                  <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {activeAudioId === leadArticle.id && isAudioPlaying
                      ? 'বুলেটিন চলছে'
                      : `অডিও বুলেটিন শুনুন (${leadArticle.audioDurationLabel})`}
                  </span>
                </button>

                {!publicMode && (
                  <button
                    type="button"
                    onClick={() => onOpenInStudio(leadArticle)}
                    className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)] px-4 py-2 text-xs font-semibold text-[var(--nyt-ink-primary)] whitespace-nowrap shrink-0 transition-colors hover:bg-[var(--nyt-well)]"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
                    <span>স্টুডিও কার্ড প্রিভিউ</span>
                  </button>
                )}
              </div>
            </div>
          </article>

          {/* Top Briefing Rail (Cols 8-12 on Desktop) */}
          <aside
            aria-label="শীর্ষ সংবাদ ব্রিফিং"
            className={
              isMobilePreview
                ? 'space-y-4'
                : 'border-t-2 border-[var(--nyt-border-strong)] pt-4 lg:col-span-5'
            }
          >
            <div className="flex items-baseline justify-between border-b border-[var(--nyt-border)] pb-2">
              <h2 className="font-bangla text-sm font-bold text-[var(--nyt-ink-primary)]">
                {lang === 'en' ? 'Top News Briefing' : 'শীর্ষ সংবাদ ব্রিফিং'}
              </h2>
              <span className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
                {lang === 'en' ? 'Editorial Picks' : 'সম্পাদকীয় বাছাই'}
              </span>
            </div>

            <div>
              {briefingRail.map((item) => (
                <article
                  key={item.id}
                  className="nyt-rule-dotted group flex items-start gap-4 py-4 last:border-b-0"
                >
                  <figure className="w-24 shrink-0">
                    <button
                      type="button"
                      onClick={() => openArticle(item)}
                      aria-label={item.headline}
                      className="block aspect-[3/2] w-full overflow-hidden border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] text-left"
                    >
                      {item.imageUrl && !failedImages[item.id] ? (
                        <img
                          src={item.imageUrl}
                          alt={item.imageAlt}
                          width={1200}
                          height={800}
                          referrerPolicy="no-referrer"
                          onError={() => markImageFailed(item.id)}
                          className="nyt-photojournalism h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />
                      ) : (
                        <EditorialFallbackCard
                          category={item.category}
                          headline={item.headline}
                          sourceName={item.sourceName}
                          compact
                        />
                      )}
                    </button>
                  </figure>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="font-bangla flex flex-wrap items-center gap-x-2 text-xs text-[var(--nyt-ink-secondary)]">
                      <span className="font-semibold text-[var(--nyt-editorial-blue-ink)]">
                        {displayCategory(item.category, lang)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatPublishTimestamp(item, lang)}</span>
                    </div>

                    <h3 className="font-editorial text-[15px] font-semibold leading-snug text-[var(--nyt-ink-primary)]">
                      <button
                        type="button"
                        onClick={() => openArticle(item)}
                        className="text-left transition-colors group-hover:text-[var(--nyt-editorial-blue-ink)]"
                      >
                        {item.headline}
                      </button>
                    </h3>

                    <div className="flex flex-wrap items-center gap-4">
                      <button
                        type="button"
                        onClick={() => onPlayArticle(item)}
                        className="font-bangla inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[var(--nyt-ink-secondary)] transition-colors hover:text-[var(--nyt-editorial-blue-ink)]"
                      >
                        <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>শুনুন ({item.audioDurationLabel})</span>
                      </button>
                      {!publicMode && (
                        <button
                          type="button"
                          onClick={() => onOpenInStudio(item)}
                          className="font-bangla inline-flex min-h-[36px] items-center text-xs font-medium text-[var(--nyt-ink-secondary)] transition-colors hover:text-[var(--nyt-ink-primary)]"
                        >
                          কার্ড দেখুন
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </aside>
        </section>

        {/* Category Segmented Filter & Archive Grid (48px section rhythm) */}
        <section
          aria-label="বিভাগ অনুযায়ী সংবাদ"
          className="mt-12 space-y-6 border-t-2 border-[var(--nyt-border-strong)] pt-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--nyt-border)] pb-4">
            <h2 className="font-bangla text-lg font-bold text-[var(--nyt-ink-primary)]">
              {lang === 'en' ? 'Sections & Analysis' : 'বিভাগীয় সংবাদ ও বিশ্লেষণ'}
            </h2>

            <div className="flex items-center gap-1 overflow-x-auto rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-1">
              {FILTER_CATEGORIES.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedCategory(category)}
                  aria-pressed={selectedCategory === category}
                  className={`font-bangla min-h-[36px] rounded-sm px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    selectedCategory === category
                      ? 'bg-[var(--nyt-ink-primary)] font-semibold text-[var(--nyt-canvas)]'
                      : 'text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]'
                  }`}
                >
                  {displayCategory(category, lang)}
                </button>
              ))}
            </div>
          </div>

          <div
            className={
              isMobilePreview && !publicMode
                ? 'grid grid-cols-1 gap-6'
                : 'grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3'
            }
          >
            {filteredArchive.map((article) => (
              <article
                key={article.id}
                className="group flex flex-col justify-between border border-[var(--nyt-border)] bg-[var(--nyt-surface)] transition-colors hover:border-[var(--nyt-border-strong)]"
              >
                <div>
                  <figure className="w-full">
                    <button
                      type="button"
                      onClick={() => openArticle(article)}
                      aria-label={article.headline}
                      className="relative block aspect-[3/2] w-full overflow-hidden border-b border-[var(--nyt-border)] bg-[var(--nyt-canvas)] text-left"
                    >
                      {article.imageUrl && !failedImages[article.id] ? (
                        <img
                          src={article.imageUrl}
                          alt={article.imageAlt}
                          width={1200}
                          height={800}
                          referrerPolicy="no-referrer"
                          onError={() => markImageFailed(article.id)}
                          className="nyt-photojournalism h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <EditorialFallbackCard
                          category={article.category}
                          headline={article.headline}
                          sourceName={article.sourceName}
                        />
                      )}
                    </button>
                    <figcaption className="mt-2 px-4">
                      <span className="font-bangla nyt-credit-line block">
                        {article.photoCredit}
                      </span>
                    </figcaption>
                  </figure>

                  <div className="space-y-2 p-4">
                    <div className="font-bangla flex flex-wrap items-center gap-x-2 text-xs text-[var(--nyt-ink-secondary)]">
                      <span className="font-semibold text-[var(--nyt-editorial-blue-ink)]">
                        {displayCategory(article.category, lang)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatPublishTimestamp(article, lang)}</span>
                    </div>

                    <h3 className="font-editorial text-lg font-bold leading-snug text-[var(--nyt-ink-primary)]">
                      <button
                        type="button"
                        onClick={() => openArticle(article)}
                        className="text-left transition-colors group-hover:text-[var(--nyt-editorial-blue-ink)]"
                      >
                        {article.headline}
                      </button>
                    </h3>

                    <p className="font-bangla editorial-prose text-sm text-[var(--nyt-ink-primary)]">
                      {article.deck}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-[var(--nyt-border)] px-4 py-2 text-xs text-[var(--nyt-ink-secondary)]">
                  <span className="truncate font-medium text-[var(--nyt-ink-secondary)]">
                    {lang === 'en' ? 'Source:' : 'সূত্র:'} {article.sourceName}
                  </span>
                  <button
                    type="button"
                    onClick={() => onPlayArticle(article)}
                    className="font-bangla inline-flex min-h-[36px] items-center gap-1.5 font-semibold text-[var(--nyt-editorial-blue-ink)] whitespace-nowrap shrink-0 hover:underline"
                  >
                    <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{article.audioDurationLabel}</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>

      {/* Article Reader Modal (Zero shadow, 2px structural rule, 65ch AAA prose) */}
      {readingArticle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={readingArticle.headline}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setReadingArticle(null)}
        >
          <div
            className="max-h-[88vh] w-full max-w-2xl overflow-y-auto border-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)] p-6 sm:p-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[var(--nyt-border)] pb-4">
              <div className="font-bangla flex flex-wrap items-center gap-2 text-xs text-[var(--nyt-ink-secondary)]">
                <span className="font-semibold text-[var(--nyt-signal-red-ink)]">
                  {displayCategory(readingArticle.category, lang)}
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatPublishTimestamp(readingArticle, lang)}</span>
              </div>
              <button
                type="button"
                onClick={() => setReadingArticle(null)}
                aria-label={lang === 'en' ? 'Close' : 'বন্ধ করুন'}
                className="inline-flex h-10 w-10 items-center justify-center border border-[var(--nyt-border)] text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <h2 className="font-editorial mt-6 text-2xl font-bold leading-snug text-[var(--nyt-ink-primary)]">
              {readingArticle.headline}
            </h2>

            <p className="font-bangla editorial-prose mt-4 text-base text-[var(--nyt-ink-primary)]">
              {readingArticle.deck}
            </p>

            {readingArticle.imageUrl && !failedImages[readingArticle.id] ? (
              <figure className="mt-6 w-full">
                <div className="aspect-video w-full overflow-hidden border border-[var(--nyt-border)] bg-[var(--nyt-canvas)]">
                  <img
                    src={readingArticle.imageUrl}
                    alt={readingArticle.imageAlt}
                    width={readingArticle.imageWidth}
                    height={readingArticle.imageHeight}
                    referrerPolicy="no-referrer"
                    onError={() => markImageFailed(readingArticle.id)}
                    className="nyt-photojournalism h-full w-full object-cover"
                  />
                </div>
                <figcaption className="mt-2 space-y-1">
                  <p className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
                    {readingArticle.captionBn}
                  </p>
                  <span className="font-bangla nyt-credit-line block">
                    {readingArticle.photoCredit}
                  </span>
                </figcaption>
              </figure>
            ) : (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-l-2 border-[#D4AF37] bg-[var(--nyt-well)] px-4 py-2.5 text-xs text-[var(--nyt-ink-secondary)]">
                <span className="font-bangla font-semibold text-[var(--nyt-ink-primary)]">
                  {lang === 'en' ? 'Banglar Voice Desk' : 'বাংলার ভয়েস ডেস্ক'}
                </span>
                <span className="font-bangla">
                  {lang === 'en' ? 'Source:' : 'সূত্র:'} {readingArticle.sourceName}
                </span>
              </div>
            )}

            <div className="font-bangla editorial-prose mt-6 space-y-4 text-[16px] text-[var(--nyt-ink-primary)]">
              {readingArticle.bodyParagraphs.length > 0 ? (
                readingArticle.bodyParagraphs.map((para, index) => (
                  <p key={index}>{para}</p>
                ))
              ) : (
                <p className="text-sm text-[var(--nyt-ink-secondary)]">
                  এই প্রতিবেদনের পূর্ণাঙ্গ বিবরণ এখনো প্রক্রিয়াধীন রয়েছে। মূল উৎস লিংকে গিয়ে বিস্তারিত পড়তে পারেন।
                </p>
              )}
            </div>

            <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--nyt-border)] pt-4 text-xs">
              <a
                href={readingArticle.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 font-semibold text-[var(--nyt-editorial-blue-ink)] hover:underline"
              >
                <span>যাচাইকৃত সূত্র: {readingArticle.sourceName}</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyPermalink(readingArticle)}
                  className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-3 py-2 font-semibold text-[var(--nyt-ink-primary)] hover:border-[var(--nyt-border-strong)]"
                >
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {copiedSlug === readingArticle.slug ? 'লিংক কপি হয়েছে' : 'শেয়ার লিংক'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onPlayArticle(readingArticle);
                    setReadingArticle(null);
                  }}
                  className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 font-semibold text-[var(--nyt-accent-ink)] hover:opacity-90"
                >
                  <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>অডিও শুনুন</span>
                </button>
                {!publicMode && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenInStudio(readingArticle);
                      setReadingArticle(null);
                    }}
                    className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)] px-4 py-2 font-semibold text-[var(--nyt-ink-primary)] hover:bg-[var(--nyt-well)]"
                  >
                    <span>সোশ্যাল কার্ড তৈরি করুন</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
