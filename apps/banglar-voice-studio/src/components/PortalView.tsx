import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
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
import { ReaderUtilityBar, type ReaderFontSize } from './ReaderUtilityBar';
import { SafeNewsImage } from './SafeNewsImage';

const AudioBadgeIcon = memo(() => (
  <Headphones className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
));
AudioBadgeIcon.displayName = 'AudioBadgeIcon';

const AudioSmallIcon = memo(() => (
  <Headphones className="h-3 w-3 shrink-0" aria-hidden="true" />
));
AudioSmallIcon.displayName = 'AudioSmallIcon';

const INITIAL_ARCHIVE_COUNT = 12;

interface PortalViewProps {
  livePackages: BroadcastPackageRecord[];
  publicArticles?: NewsArticle[];
  isLoading?: boolean;
  publicMode?: boolean;
  lang?: 'bn' | 'en';
  activeNavTab?: string;
  selectedCategory?: string;
  onSelectCategory?: (category: string) => void;
  onReturnHome?: () => void;
  activeArticleSlug?: string | null;
  onNavigateArticle?: (article: NewsArticle | null) => void;
  activeAudioId: string | null;
  isAudioPlaying: boolean;
  breakingOverride?: boolean;
  freezeActive?: boolean;
  onPlayArticle: (article: NewsArticle) => void;
  onOpenInStudio: (article: NewsArticle) => void;
  onRetryFeed?: () => void;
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
  'জাতীয়',
  'বাংলাদেশ',
  'রাজনীতি',
  'আন্তর্জাতিক',
  'অর্থনীতি',
  'বাণিজ্য',
  'খেলাধুলা',
  'প্রযুক্তি',
  'বিনোদন',
  'বিজ্ঞান',
  'স্বাস্থ্য',
  'জলবায়ু',
] as const;

const READER_FONT_KEY = 'bv_reader_font_size';

function formatRelativeTime(article: NewsArticle, lang: 'bn' | 'en'): string {
  const rawIso = String(article.publishedAt || '').trim();
  if (rawIso) {
    const ms = Date.parse(rawIso);
    if (Number.isFinite(ms) && ms > 0) {
      const diffMin = Math.floor((Date.now() - ms) / 60000);
      if (diffMin >= 0 && diffMin < 60) {
        return lang === 'en'
          ? `${Math.max(1, diffMin)}m ago`
          : `${toBnDigits(Math.max(1, diffMin))} মিনিট আগে`;
      }
      if (diffMin >= 60 && diffMin < 24 * 60) {
        const hrs = Math.floor(diffMin / 60);
        return lang === 'en' ? `${hrs}h ago` : `${toBnDigits(hrs)} ঘণ্টা আগে`;
      }
      try {
        return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'bn-BD', {
          timeZone: 'Asia/Dhaka',
          day: 'numeric',
          month: 'short',
        }).format(new Date(ms));
      } catch {
        return new Date(ms).toISOString().slice(0, 10);
      }
    }
  }
  return lang === 'en' ? 'Dhaka Desk' : 'ঢাকা ডেস্ক';
}

function resolveCategoryBn(rawCategory: string, sourceName = '', headline = ''): string {
  const cleaned = String(rawCategory || '').trim();
  const lower = cleaned.toLowerCase();
  const isGenericNational = !cleaned || lower === 'national' || cleaned === 'জাতীয়';
  if (isGenericNational) {
    if (/science/i.test(sourceName)) return 'বিজ্ঞান';
    if (/\btech|technology/i.test(sourceName)) return 'প্রযুক্তি';
    if (/health/i.test(sourceName)) return 'স্বাস্থ্য';
    if (/sport/i.test(sourceName)) return 'খেলাধুলা';
    if (/business|econom/i.test(sourceName)) return 'বাণিজ্য';
    if (/climate|environment/i.test(sourceName)) return 'জলবায়ু';
    if (!BANGLADESH_LOCAL_RE.test(headline) && (FOREIGN_SOURCE_RE.test(sourceName) || FOREIGN_TOPIC_RE.test(headline))) {
      return 'আন্তর্জাতিক';
    }
  }
  if (!cleaned) return 'বাংলাদেশ';
  if (BENGALI_CHAR_RE.test(cleaned)) return cleaned;
  return CATEGORY_LABEL_BN[lower] ?? 'আন্তর্জাতিক';
}

const BN_TO_ASCII_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

function toAsciiDigits(raw: string): string {
  return String(raw || '').replace(/[০-৯]/g, (d) => BN_TO_ASCII_MAP[d] ?? d);
}

function toBnDigits(raw: string | number): string {
  const map = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(raw).replace(/\d/g, (d) => map[Number(d)] ?? d);
}

function formatReadMinutes(rawReadMinutes: string, lang: 'bn' | 'en'): string {
  const digits = toAsciiDigits(rawReadMinutes).match(/\d+/);
  const mins = digits ? Math.max(1, Number(digits[0])) : 2;
  if (lang === 'en') return `${mins} min read`;
  return `${toBnDigits(mins)} মিনিট পড়া`;
}

function formatDurationLabel(rawLabel: string, lang: 'bn' | 'en'): string {
  const cleaned = String(rawLabel || '').trim() || '01:00';
  return lang === 'en' ? toAsciiDigits(cleaned) : toBnDigits(toAsciiDigits(cleaned));
}

function formatFreshnessAge(article: NewsArticle | undefined, lang: 'bn' | 'en'): { label: string; isStale: boolean } | null {
  if (!article?.publishedAt) return null;
  const ms = Date.parse(article.publishedAt);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const diffMin = Math.floor((Date.now() - ms) / 60000);
  if (diffMin < 0) return null;
  const isStale = diffMin >= 120;
  if (diffMin < 60) {
    return {
      isStale: false,
      label: lang === 'en' ? `Updated ${Math.max(1, diffMin)}m ago` : `আপডেট ${toBnDigits(Math.max(1, diffMin))} মিনিট আগে`,
    };
  }
  const hrs = Math.floor(diffMin / 60);
  return {
    isStale,
    label: lang === 'en' ? `Latest report ${hrs}h ago` : `সর্বশেষ প্রতিবেদন ${toBnDigits(hrs)} ঘণ্টা আগে`,
  };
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
  isLoading = false,
  publicMode = false,
  lang = 'bn',
  activeNavTab = 'all',
  selectedCategory: controlledCategory,
  onSelectCategory,
  onReturnHome,
  activeArticleSlug = null,
  onNavigateArticle,
  activeAudioId,
  isAudioPlaying,
  breakingOverride = true,
  freezeActive = false,
  onPlayArticle,
  onOpenInStudio,
  onRetryFeed,
}: PortalViewProps) {
  const [localCategory, setLocalCategory] = useState<string>('সব');
  const selectedCategory = controlledCategory ?? localCategory;
  const setSelectedCategory = (cat: string) => {
    setLocalCategory(cat);
    onSelectCategory?.(cat);
  };
  const [viewportMode, setViewportMode] = useState<'desktop' | 'mobile'>('desktop');
  const [visibleArchiveCount, setVisibleArchiveCount] = useState<number>(INITIAL_ARCHIVE_COUNT);
  const [readingArticle, setReadingArticle] = useState<NewsArticle | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [readerFontSize, setReaderFontSize] = useState<ReaderFontSize>(() => {
    if (typeof window === 'undefined') return 'md';
    try {
      const saved = localStorage.getItem(READER_FONT_KEY);
      if (saved === 'sm' || saved === 'md' || saved === 'lg') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'md';
  });
  const handleFontSizeChange = (next: ReaderFontSize) => {
    setReaderFontSize(next);
    try {
      localStorage.setItem(READER_FONT_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };
  const readerBodySizeClass =
    readerFontSize === 'sm'
      ? 'text-[15px] sm:text-[16px]'
      : readerFontSize === 'lg'
        ? 'text-[19px] sm:text-[21px]'
        : 'text-[17px] sm:text-[18px]';
  const [translatedMap, setTranslatedMap] = useState<
    Record<string, { headline: string; deck: string; bodyParagraphs: string[]; provider: string }>
  >({});
  const [translationState, setTranslationState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [showOriginalBn, setShowOriginalBn] = useState(false);

  const apiBase = (
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL
      ? String((import.meta as any).env.VITE_API_BASE_URL)
      : 'https://banglar-voice-api.onrender.com'
  ).replace(/\/+$/, '');

  useEffect(() => {
    setShowOriginalBn(false);
  }, [activeArticleSlug, readingArticle?.id, lang]);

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
    const seenIds = new Set(liveArticles.map((a) => a.id));
    const merged = [...liveArticles, ...baseArticles.filter((a) => !seenIds.has(a.id))];

    const normalizeSourceKey = (url?: string): string => {
      const s = String(url || '').trim().toLowerCase();
      if (!s || !s.startsWith('http')) return '';
      return s.replace(/[?#].*$/, '').replace(/\/+$/, '');
    };
    const normalizeSlugKey = (slug?: string): string => {
      return String(slug || '')
        .trim()
        .toLowerCase()
        .replace(/-[a-z0-9]{5,8}$/, '')
        .replace(/[^a-z0-9\u0980-\u09FF-]+/g, '');
    };
    const normalizeHeadlineKey = (headline?: string): string => {
      return stripRawCreditLeak(String(headline || ''))
        .toLowerCase()
        .replace(/[\s\p{P}\p{S}]+/gu, '');
    };
    const scoreArticle = (a: NewsArticle): number => {
      let score = 0;
      if (BENGALI_CHAR_RE.test(String(a.headline || ''))) score += lang === 'bn' ? 10 : 1;
      if (a.headlineEn && a.headlineEn.trim() !== a.headline && /[a-zA-Z]{2,}/.test(a.headlineEn)) score += lang === 'en' ? 10 : 2;
      if (Array.isArray(a.bodyParagraphs)) score += Math.min(8, a.bodyParagraphs.length * 2);
      if (a.imageUrl && !isBrokenImageUrl(a.imageUrl)) score += 3;
      return score;
    };

    // Normalize and filter strictly by edition language before deduplicating
    const langFiltered = merged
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
      })
      .filter((a) => {
        if (!a.headline) return false;
        const hasBn = BENGALI_CHAR_RE.test(a.headline);
        if (lang === 'bn') {
          return hasBn;
        }
        // English edition: require native English headline OR distinct stored English headline
        const hasDistinctEn = Boolean(
          a.headlineEn?.trim() &&
            a.headlineEn.trim() !== a.headline &&
            /[a-zA-Z]{2,}/.test(a.headlineEn),
        );
        return !hasBn || hasDistinctEn;
      });

    // Deduplicate across sourceUrl, normalized event slug key, and headline signature
    const deduped: NewsArticle[] = [];
    const byKey = new Map<string, number>();

    for (const art of langFiltered) {
      const keys = [
        normalizeSourceKey(art.sourceUrl) && `src:${normalizeSourceKey(art.sourceUrl)}`,
        normalizeSlugKey(art.slug) && `slug:${normalizeSlugKey(art.slug)}`,
        normalizeHeadlineKey(art.headline) && `hl:${normalizeHeadlineKey(art.headline)}`,
      ].filter(Boolean) as string[];

      let existingIdx = -1;
      for (const k of keys) {
        if (byKey.has(k)) {
          existingIdx = byKey.get(k)!;
          break;
        }
      }

      if (existingIdx === -1) {
        const newIdx = deduped.length;
        deduped.push(art);
        for (const k of keys) byKey.set(k, newIdx);
      } else if (scoreArticle(art) > scoreArticle(deduped[existingIdx])) {
        deduped[existingIdx] = art;
        for (const k of keys) byKey.set(k, existingIdx);
      }
    }

    return deduped;
  }, [livePackages, publicArticles, lang]);

  const permalinkArticle = useMemo(() => {
    if (!activeArticleSlug) return null;
    return (
      combinedArticles.find(
        (a) => a.slug === activeArticleSlug || a.id === activeArticleSlug,
      ) ?? null
    );
  }, [activeArticleSlug, combinedArticles]);

  const activeArticleForTranslation = permalinkArticle ?? readingArticle;

  useEffect(() => {
    if (lang !== 'en' || showOriginalBn || !activeArticleForTranslation) {
      setTranslationState('idle');
      return;
    }
    const slug = activeArticleForTranslation.slug;
    const hasStoredEn =
      Boolean(activeArticleForTranslation.headlineEn?.trim()) &&
      activeArticleForTranslation.headlineEn?.trim() !== activeArticleForTranslation.headline;
    if (!slug || hasStoredEn || translatedMap[slug]) {
      setTranslationState('idle');
      return;
    }
    let alive = true;
    setTranslationState('loading');
    fetch(`${apiBase}/api/public/articles/${encodeURIComponent(slug)}/translate?lang=en`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive) return;
        if (data?.ok && data.headline) {
          setTranslatedMap((prev) => ({
            ...prev,
            [slug]: {
              headline: data.headline,
              deck: data.deck || '',
              bodyParagraphs: Array.isArray(data.bodyParagraphs) ? data.bodyParagraphs : [],
              provider: String(data.provider || 'ai'),
            },
          }));
          setTranslationState('idle');
        } else {
          setTranslationState('error');
        }
      })
      .catch(() => {
        if (alive) setTranslationState('error');
      });
    return () => {
      alive = false;
    };
  }, [lang, showOriginalBn, activeArticleForTranslation, apiBase, translatedMap]);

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
  const secondaryLeads = remainingArticles.slice(0, 3);
  const briefingRail = remainingArticles.slice(3, 9).length > 0 ? remainingArticles.slice(3, 9) : remainingArticles.slice(0, 5);
  const requestedEnSlugsRef = useRef<Set<string>>(new Set());

  const topEnSlugsKey = [leadArticle?.slug, ...secondaryLeads.map((a) => a.slug), ...briefingRail.slice(0, 3).map((a) => a.slug)].filter(Boolean).join('|');
  useEffect(() => {
    if (lang !== 'en' || showOriginalBn) return;
    const targets = [leadArticle, ...secondaryLeads, ...briefingRail.slice(0, 3)]
      .filter((a): a is NewsArticle => Boolean(a?.slug))
      .filter((a) => !a.headlineEn?.trim() || a.headlineEn.trim() === a.headline)
      .filter((a) => !requestedEnSlugsRef.current.has(a.slug))
      .slice(0, 6);
    if (targets.length === 0) return;

    let alive = true;
    (async () => {
      for (const art of targets) {
        if (!alive) break;
        requestedEnSlugsRef.current.add(art.slug);
        try {
          const res = await fetch(`${apiBase}/api/public/articles/${encodeURIComponent(art.slug)}/translate?lang=en`);
          if (!res.ok) continue;
          const data = await res.json();
          if (alive && data?.ok && data.headline) {
            setTranslatedMap((prev) => ({
              ...prev,
              [art.slug]: {
                headline: data.headline,
                deck: data.deck || '',
                bodyParagraphs: Array.isArray(data.bodyParagraphs) ? data.bodyParagraphs : [],
                provider: String(data.provider || 'ai'),
              },
            }));
          }
        } catch {
          // Leave Bengali fallback in place quietly on transient errors
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [lang, showOriginalBn, topEnSlugsKey, apiBase]);
  const filteredArchive =
    selectedCategory === 'সব'
      ? remainingArticles
      : combinedArticles.filter((a) =>
          selectedCategory === 'জাতীয়'
            ? a.category === 'জাতীয়' || a.category === 'বাংলাদেশ'
            : a.category === selectedCategory,
        );

  const isMobilePreview = viewportMode === 'mobile';

  if (permalinkArticle) {
    const sameCategory = combinedArticles.filter(
      (a) => a.id !== permalinkArticle.id && a.category === permalinkArticle.category,
    );
    const otherStories = combinedArticles.filter(
      (a) => a.id !== permalinkArticle.id && a.category !== permalinkArticle.category,
    );
    const relatedStories = [...sameCategory, ...otherStories].slice(0, 3);
    const storedEn =
      permalinkArticle.headlineEn?.trim() &&
      permalinkArticle.headlineEn.trim() !== permalinkArticle.headline
        ? {
            headline: permalinkArticle.headlineEn.trim(),
            deck: permalinkArticle.deckEn?.trim() || '',
            bodyParagraphs: permalinkArticle.bodyParagraphsEn || [],
            provider: 'stored_bilingual',
          }
        : undefined;
    const translated =
      lang === 'en' && !showOriginalBn
        ? storedEn ?? translatedMap[permalinkArticle.slug]
        : undefined;
    const shownHeadline = translated?.headline || permalinkArticle.headline;
    const shownDeck = translated?.deck || permalinkArticle.deck;
    const shownParagraphs =
      translated?.bodyParagraphs && translated.bodyParagraphs.length > 0
        ? translated.bodyParagraphs
        : permalinkArticle.bodyParagraphs;

    return (
      <div data-surface="reader" className="space-y-8">
        <div className="sticky top-[44px] z-30 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nyt-border)] bg-[var(--nyt-canvas)]/98 py-2.5 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => onNavigateArticle?.(null)}
            className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] px-3.5 py-1.5 text-xs font-semibold text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-ink-primary)] hover:text-[var(--nyt-canvas)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{lang === 'en' ? 'Back to News' : 'মূল পাতায় ফিরুন'}</span>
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
              <span>{formatReadMinutes(permalinkArticle.readMinutes, lang)}</span>
            </div>

            {lang === 'en' && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-[var(--nyt-editorial-blue)] bg-[var(--nyt-well)] px-3 py-2 text-xs text-[var(--nyt-ink-secondary)]">
                <span>
                  {translationState === 'loading'
                    ? 'Translating full report to English...'
                    : translated
                      ? translated.provider === 'stored_bilingual'
                        ? 'English edition · Bilingual newsroom report'
                        : 'English edition · Translated from Bengali original'
                      : showOriginalBn
                        ? 'Showing original Bengali edition'
                        : 'English translation unavailable right now · Showing original Bengali'}
                </span>
                {(translated || showOriginalBn) && (
                  <button
                    type="button"
                    onClick={() => setShowOriginalBn((v) => !v)}
                    className="font-semibold text-[var(--nyt-editorial-blue-ink)] hover:underline"
                  >
                    {showOriginalBn ? 'Show English' : 'View original বাংলা'}
                  </button>
                )}
              </div>
            )}

            <h1 className="font-editorial text-3xl font-bold leading-[1.25] text-[var(--nyt-ink-primary)] sm:text-4xl">
              {shownHeadline}
            </h1>

            <p className="font-bangla editorial-prose text-base text-[var(--nyt-ink-secondary)] sm:text-lg">
              {shownDeck}
            </p>
          </div>

          <ReaderUtilityBar
            title={shownHeadline}
            bodyText={shownParagraphs.join(' ')}
            shareUrl={`https://banglar-voice-studio.vercel.app/news/${encodeURIComponent(permalinkArticle.slug)}`}
            lang={lang}
            fontSize={readerFontSize}
            onChangeFontSize={handleFontSizeChange}
            sticky={false}
          />

          <figure>
            <div className="aspect-video w-full overflow-hidden border border-[var(--nyt-border)] bg-[#0A0F1A]">
              <SafeNewsImage
                src={permalinkArticle.imageUrl}
                alt={permalinkArticle.imageAlt || permalinkArticle.headline}
                width={permalinkArticle.imageWidth || 1280}
                height={permalinkArticle.imageHeight || 720}
                targetWidth={720}
                priority={true}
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

          <div
            className={`font-bangla editorial-prose mx-auto max-w-[68ch] space-y-5 leading-[1.75] text-[var(--nyt-ink-primary)] ${readerBodySizeClass}`}
          >
            {shownParagraphs.length > 0 ? (
              shownParagraphs.map((para, idx) => (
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

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--nyt-border)] pt-4">
            <button
              type="button"
              onClick={() => onPlayArticle(permalinkArticle)}
              className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)]"
            >
              <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {lang === 'en'
                  ? `Play Audio Bulletin (${formatDurationLabel(permalinkArticle.audioDurationLabel, lang)})`
                  : `অডিও বুলেটিন চালান (${formatDurationLabel(permalinkArticle.audioDurationLabel, lang)})`}
              </span>
            </button>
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
            aria-label={lang === 'en' ? 'Related Stories' : 'সম্পর্কিত আরও সংবাদ'}
            className="border-t-2 border-[var(--nyt-border-strong)] pt-6"
          >
            <h2 className="font-bangla mb-5 text-lg font-bold text-[var(--nyt-ink-primary)]">
              {lang === 'en' ? 'Related Stories' : 'সম্পর্কিত আরও সংবাদ'}
            </h2>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              {relatedStories.map((rel) => (
                <article
                  key={rel.id}
                  className="group flex flex-col border border-[var(--nyt-border)] bg-[var(--nyt-surface)] transition-colors hover:border-[var(--nyt-border-strong)]"
                >
                  <button
                    type="button"
                    onClick={() => openArticle(rel)}
                    aria-label={rel.headline}
                    className="block aspect-video w-full overflow-hidden border-b border-[var(--nyt-border)] bg-[#0A0F1A] text-left"
                  >
                    <SafeNewsImage
                      src={rel.imageUrl}
                      alt={rel.imageAlt || rel.headline}
                      width={640}
                      height={360}
                      targetWidth={460}
                      className="nyt-photojournalism h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                  </button>
                  <div className="space-y-2 p-4">
                    <div className="font-bangla flex flex-wrap items-center gap-x-2 text-xs text-[var(--nyt-ink-secondary)]">
                      <span className="font-semibold text-[var(--nyt-editorial-blue-ink)]">
                        {displayCategory(rel.category, lang)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatRelativeTime(rel, lang)}</span>
                    </div>
                    <h3 className="font-editorial text-base font-bold leading-snug text-[var(--nyt-ink-primary)]">
                      <button
                        type="button"
                        onClick={() => openArticle(rel)}
                        className="text-left transition-colors group-hover:text-[var(--nyt-editorial-blue-ink)]"
                      >
                        {lang === 'en'
                          ? rel.headlineEn || translatedMap[rel.slug]?.headline || rel.headline
                          : rel.headline}
                      </button>
                    </h3>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  if (!leadArticle && isLoading) {
    return (
      <div
        data-surface="reader"
        aria-busy="true"
        aria-label={lang === 'en' ? 'Loading latest news' : 'সর্বশেষ সংবাদ লোড হচ্ছে'}
        className="space-y-6"
      >
        {/* Masthead strip skeleton */}
        <div className="h-[44px] w-full border-y-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-well)]/60" />
        {/* Breaking ticker bar skeleton */}
        <div className="h-[40px] w-full border-b border-[var(--nyt-border)] bg-[var(--nyt-well)]/40" />
        {/* Asymmetric 12-col lead grid skeleton matching final hydrated height */}
        <section className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
          <div className="space-y-5 border-t-[3px] border-[var(--nyt-border-strong)] pt-5 lg:col-span-7 lg:border-r lg:border-r-[var(--nyt-border)] lg:pr-8">
            <div className="aspect-video w-full animate-pulse border border-[var(--nyt-border)] bg-[var(--nyt-well)]" />
            <div className="space-y-3">
              <div className="h-4 w-40 animate-pulse bg-[var(--nyt-well)]" />
              <div className="h-9 w-full animate-pulse bg-[var(--nyt-well)]" />
              <div className="h-9 w-4/5 animate-pulse bg-[var(--nyt-well)]" />
              <div className="h-5 w-full animate-pulse bg-[var(--nyt-well)]" />
              <div className="h-5 w-11/12 animate-pulse bg-[var(--nyt-well)]" />
            </div>
          </div>
          <div className="space-y-5 border-t-[3px] border-[var(--nyt-border-strong)] pt-5 lg:col-span-5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="flex gap-4 border-b border-[var(--nyt-border)] pb-5"
              >
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-24 animate-pulse bg-[var(--nyt-well)]" />
                  <div className="h-5 w-full animate-pulse bg-[var(--nyt-well)]" />
                  <div className="h-5 w-3/4 animate-pulse bg-[var(--nyt-well)]" />
                </div>
                <div className="h-20 w-28 shrink-0 animate-pulse bg-[var(--nyt-well)]" />
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (!leadArticle) {
    return (
      <div
        data-surface="reader"
        className="flex min-h-[420px] flex-col items-center justify-center gap-4 border-y-2 border-[var(--nyt-border-strong)] py-10 text-center"
      >
        <h1 className="font-editorial text-xl font-bold text-[var(--nyt-ink-primary)]">
          {lang === 'en'
            ? 'Verified news is temporarily unavailable'
            : 'যাচাইকৃত সংবাদ এখনো উপলব্ধ নয়'}
        </h1>
        <p className="font-bangla max-w-md text-sm text-[var(--nyt-ink-secondary)]">
          {lang === 'en'
            ? 'New published reports will appear here automatically. You can also try reloading now.'
            : 'নতুন প্রতিবেদন প্রকাশিত হলে এখানে দেখানো হবে। প্রয়োজনে পুনরায় লোড করুন।'}
        </p>
        {onRetryFeed && (
          <button
            type="button"
            onClick={onRetryFeed}
            className="font-bangla inline-flex min-h-[42px] items-center rounded-sm bg-[var(--nyt-ink-primary)] px-5 py-2 text-xs font-semibold text-[var(--nyt-canvas)] hover:opacity-90"
          >
            {lang === 'en' ? 'Reload feed' : 'পুনরায় লোড'}
          </button>
        )}
      </div>
    );
  }

  const isCategoryEdition =
    Boolean(publicMode) &&
    activeNavTab !== 'all' &&
    activeNavTab !== 'video' &&
    activeNavTab !== 'epaper';

  const editionArticles = isCategoryEdition
    ? combinedArticles.filter((a) =>
        activeNavTab === 'জাতীয়'
          ? a.category === 'জাতীয়' || a.category === 'বাংলাদেশ'
          : a.category === activeNavTab,
      )
    : [];
  const hasEditionMatches = editionArticles.length > 0;
  const displayedEditionArticles = hasEditionMatches
    ? editionArticles
    : combinedArticles.slice(0, 9);

  if (isCategoryEdition) {
    const editionLabel = displayCategory(activeNavTab, lang);
    return (
      <div data-surface="reader" className="space-y-6">
        <header className="space-y-3 border-b-2 border-[var(--nyt-border-strong)] pb-5">
          {onReturnHome && (
            <button
              type="button"
              onClick={onReturnHome}
              className="font-bangla inline-flex min-h-[38px] items-center gap-1.5 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] px-3 py-1.5 text-xs font-semibold text-[var(--nyt-ink-primary)] transition-colors hover:border-[var(--nyt-border-strong)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{lang === 'en' ? 'Back to Latest News' : 'সর্বশেষ সংবাদে ফিরুন'}</span>
            </button>
          )}
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h1 className="font-editorial text-2xl font-bold leading-tight text-[var(--nyt-ink-primary)] sm:text-3xl">
              {lang === 'en'
                ? `Section Edition: ${editionLabel}`
                : `বিভাগীয় সংস্করণ: ${editionLabel}`}
            </h1>
            <span className="font-bangla text-xs font-semibold text-[var(--nyt-ink-secondary)]">
              {lang === 'en'
                ? `${editionArticles.length} Verified ${editionArticles.length === 1 ? 'Report' : 'Reports'}`
                : `${toBnDigits(editionArticles.length)}টি যাচাইকৃত প্রতিবেদন`}
            </span>
          </div>
        </header>

        {!hasEditionMatches && (
          <div
            role="status"
            className="font-bangla border-l-2 border-[var(--nyt-signal-red)] bg-[var(--nyt-well)] px-4 py-3 text-sm text-[var(--nyt-ink-primary)]"
          >
            {lang === 'en'
              ? `No verified reports are available in ${editionLabel} right now — showing latest verified stories instead.`
              : `«${editionLabel}» বিভাগে এই মুহূর্তে কোনো প্রতিবেদন নেই — সর্বশেষ যাচাইকৃত সংবাদ দেখানো হচ্ছে।`}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {displayedEditionArticles.map((article, idx) => (
            <article
              key={article.id}
              className={`group flex flex-col justify-between border border-[var(--nyt-border)] bg-[var(--nyt-surface)] transition-colors hover:border-[var(--nyt-border-strong)]${idx >= 3 ? ' cv-news-card' : ''}`}
            >
              <div>
                <figure className="w-full">
                  <button
                    type="button"
                    onClick={() => openArticle(article)}
                    aria-label={article.headline}
                    className="relative block aspect-[3/2] w-full overflow-hidden border-b border-[var(--nyt-border)] bg-[#0A0F1A] text-left"
                  >
                    <SafeNewsImage
                      src={article.imageUrl}
                      alt={article.imageAlt || article.headline}
                      width={1200}
                      height={800}
                      targetWidth={idx === 0 ? 720 : 460}
                      priority={idx === 0}
                      className="nyt-photojournalism h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                  </button>
                  <figcaption className="mt-2 px-4">
                    <span className="font-bangla nyt-credit-line block">
                      {article.photoCredit}
                    </span>
                  </figcaption>
                </figure>

                <div className="space-y-2.5 p-5">
                  <div className="font-bangla flex flex-wrap items-center gap-x-2 text-xs text-[var(--nyt-ink-secondary)]">
                    <span className="font-bold text-[var(--nyt-editorial-blue-ink)]">
                      {displayCategory(article.category, lang)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatPublishTimestamp(article, lang)}</span>
                  </div>

                  <h2 className="font-editorial text-lg font-bold leading-snug text-[var(--nyt-ink-primary)]">
                    <button
                      type="button"
                      onClick={() => openArticle(article)}
                      className="text-left transition-colors group-hover:text-[var(--nyt-editorial-blue-ink)]"
                    >
                      {lang === 'en'
                        ? article.headlineEn || translatedMap[article.slug]?.headline || article.headline
                        : article.headline}
                    </button>
                  </h2>

                  <p className="font-bangla editorial-prose line-clamp-3 text-sm leading-relaxed text-[var(--nyt-ink-secondary)]">
                    {lang === 'en'
                      ? article.deckEn || translatedMap[article.slug]?.deck || article.deck
                      : article.deck}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-[var(--nyt-border)] px-5 py-2.5 text-xs text-[var(--nyt-ink-secondary)]">
                <span className="truncate font-medium text-[var(--nyt-ink-secondary)]">
                  {lang === 'en' ? 'Source:' : 'সূত্র:'} {article.sourceName}
                </span>
                <button
                  type="button"
                  onClick={() => onPlayArticle(article)}
                  className="font-bangla inline-flex min-h-[32px] items-center gap-1.5 font-semibold text-[var(--nyt-editorial-blue-ink)] whitespace-nowrap shrink-0 hover:underline"
                >
                  <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatDurationLabel(article.audioDurationLabel, lang)}</span>
                </button>
              </div>
            </article>
          ))}
        </div>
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
          <div className="font-bangla flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--nyt-ink-secondary)]">
            {(() => {
              const freshness = formatFreshnessAge(combinedArticles[0], lang);
              return freshness ? (
                <span className={freshness.isStale ? 'font-semibold text-[#B45309] dark:text-[#FBBF24]' : ''}>
                  {freshness.label}
                </span>
              ) : null;
            })()}
            <span aria-hidden="true">·</span>
            <span>
              {lang === 'en'
                ? `${combinedArticles.length} Verified Reports`
                : `${new Intl.NumberFormat('bn-BD').format(combinedArticles.length)}টি যাচাইকৃত প্রতিবেদন`}
            </span>
          </div>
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
            {lang === 'en'
              ? breakingArticle.headlineEn || translatedMap[breakingArticle.slug]?.headline || breakingArticle.headline
              : breakingArticle.headline}
          </button>
        </div>

        {/* 12-Column Broadsheet Front-Page Hierarchy: Lead (6) + Secondary Stack (3) + Latest Wire (3) */}
        <section
          aria-label={lang === 'en' ? 'Lead Story' : 'প্রধান সংবাদ'}
          className={
            isMobilePreview && !publicMode
              ? 'space-y-6'
              : 'grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-7'
          }
        >
          {/* Dominant Lead Story (Cols 1-6 on Desktop) */}
          <article
            className={
              isMobilePreview && !publicMode
                ? 'space-y-4 border-b border-[var(--nyt-border)] pb-6'
                : 'border-t-[3px] border-[var(--nyt-border-strong)] pt-4 lg:col-span-6 lg:border-r lg:border-r-[var(--nyt-border)] lg:pr-6'
            }
          >
            <figure className="mb-4 w-full">
              <button
                type="button"
                onClick={() => openArticle(leadArticle)}
                aria-label={leadArticle.headline}
                className="relative block aspect-video w-full overflow-hidden border border-[var(--nyt-border)] bg-[#0A0F1A] text-left"
              >
                <SafeNewsImage
                  src={leadArticle.imageUrl}
                  alt={leadArticle.imageAlt || leadArticle.headline}
                  width={leadArticle.imageWidth || 1280}
                  height={leadArticle.imageHeight || 720}
                  targetWidth={720}
                  priority={true}
                  className="nyt-photojournalism h-full w-full object-cover transition-transform duration-500 hover:scale-[1.02]"
                />
              </button>
              <figcaption className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-bangla text-xs leading-snug text-[var(--nyt-ink-secondary)]">
                  {leadArticle.captionBn}
                </p>
                <span className="font-bangla nyt-credit-line shrink-0">
                  {leadArticle.photoCredit}
                </span>
              </figcaption>
            </figure>

            <div className="space-y-3">
              <div className="font-bangla flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--nyt-ink-secondary)]">
                <span className="font-bold tracking-wide text-[var(--nyt-signal-red-ink)]">
                  {displayCategory(leadArticle.category, lang)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{formatRelativeTime(leadArticle, lang)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatReadMinutes(leadArticle.readMinutes, lang)}</span>
              </div>

              <h1 className="font-editorial text-[clamp(1.6rem,2.6vw,2.35rem)] font-bold leading-[1.24] text-[var(--nyt-ink-primary)]">
                <button
                  type="button"
                  onClick={() => openArticle(leadArticle)}
                  className="text-left transition-colors hover:text-[var(--nyt-editorial-blue-ink)]"
                >
                  {lang === 'en'
                    ? leadArticle.headlineEn || translatedMap[leadArticle.slug]?.headline || leadArticle.headline
                    : leadArticle.headline}
                </button>
              </h1>

              <p className="font-bangla editorial-prose line-clamp-2 text-[15px] leading-relaxed text-[var(--nyt-ink-secondary)] sm:text-base">
                {lang === 'en'
                  ? leadArticle.deckEn || translatedMap[leadArticle.slug]?.deck || leadArticle.deck
                  : leadArticle.deck}
              </p>

              <p className="font-bangla text-xs font-medium text-[var(--nyt-ink-secondary)]">
                {lang === 'en' ? 'Verified Desk Source:' : 'যাচাইকৃত সূত্র:'} {leadArticle.sourceName}
              </p>

              <div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--nyt-border)] pt-3.5">
                <button
                  type="button"
                  onClick={() => openArticle(leadArticle)}
                  className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm bg-[var(--nyt-ink-primary)] px-4 py-2 text-xs font-semibold text-[var(--nyt-canvas)] whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
                >
                  <span>{lang === 'en' ? 'Read Full Report' : 'পূর্ণাঙ্গ প্রতিবেদন পড়ুন'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onPlayArticle(leadArticle)}
                  className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
                >
                  <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {activeAudioId === leadArticle.id && isAudioPlaying
                      ? lang === 'en'
                        ? 'Playing Bulletin'
                        : 'বুলেটিন চলছে'
                      : lang === 'en'
                        ? `Listen Audio (${formatDurationLabel(leadArticle.audioDurationLabel, lang)})`
                        : `অডিও শুনুন (${formatDurationLabel(leadArticle.audioDurationLabel, lang)})`}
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

          {/* Secondary Lead Stack (Cols 7-9 on Desktop: 2-3 visual stories) */}
          <div
            aria-label={lang === 'en' ? 'Secondary Lead Stories' : 'গুরুত্বপূর্ণ সংবাদ'}
            className={
              isMobilePreview && !publicMode
                ? 'space-y-4'
                : 'border-t-[3px] border-[var(--nyt-border-strong)] pt-4 lg:col-span-3 lg:border-r lg:border-r-[var(--nyt-border)] lg:pr-6'
            }
          >
            <div className="mb-3 flex items-baseline justify-between border-b border-[var(--nyt-border)] pb-2">
              <h2 className="font-bangla text-sm font-bold text-[var(--nyt-ink-primary)]">
                {lang === 'en' ? 'Featured' : 'বিশেষ প্রতিবেদন'}
              </h2>
            </div>
            <div className="space-y-4">
              {secondaryLeads.map((item) => (
                <article
                  key={item.id}
                  className="nyt-rule-dotted group space-y-2 pb-4 last:border-b-0 last:pb-0"
                >
                  <button
                    type="button"
                    onClick={() => openArticle(item)}
                    aria-label={item.headline}
                    className="block aspect-video w-full overflow-hidden border border-[var(--nyt-border)] bg-[#0A0F1A] text-left"
                  >
                    <SafeNewsImage
                      src={item.imageUrl}
                      alt={item.imageAlt || item.headline}
                      width={640}
                      height={360}
                      targetWidth={460}
                      className="nyt-photojournalism h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                  </button>
                  <div className="font-bangla flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--nyt-ink-secondary)]">
                    <span className="font-bold text-[var(--nyt-editorial-blue-ink)]">
                      {displayCategory(item.category, lang)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatRelativeTime(item, lang)}</span>
                  </div>
                  <h3 className="font-editorial text-[15px] font-bold leading-snug text-[var(--nyt-ink-primary)]">
                    <button
                      type="button"
                      onClick={() => openArticle(item)}
                      className="text-left transition-colors group-hover:text-[var(--nyt-editorial-blue-ink)]"
                    >
                      {lang === 'en'
                        ? item.headlineEn || translatedMap[item.slug]?.headline || item.headline
                        : item.headline}
                    </button>
                  </h3>
                </article>
              ))}
            </div>
          </div>

          {/* Real-Time Latest Wire Rail (Cols 10-12 on Desktop) */}
          <aside
            aria-label={lang === 'en' ? 'Latest Wire' : 'সর্বশেষ সংবাদ'}
            className={
              isMobilePreview && !publicMode
                ? 'space-y-4'
                : 'border-t-[3px] border-[var(--nyt-signal-red)] pt-4 lg:col-span-3'
            }
          >
            <div className="flex items-baseline justify-between border-b border-[var(--nyt-border)] pb-2">
              <h2 className="font-bangla text-sm font-bold text-[var(--nyt-ink-primary)]">
                {lang === 'en' ? 'Latest Wire' : 'সর্বশেষ সংবাদ'}
              </h2>
              <span className="font-bangla text-[11px] font-semibold text-[var(--nyt-signal-red-ink)]">
                {lang === 'en' ? 'Updated Live' : 'নিয়মিত আপডেট'}
              </span>
            </div>

            <div>
              {briefingRail.map((item, idx) => {
                const numLabel =
                  lang === 'en'
                    ? String(idx + 1).padStart(2, '0')
                    : toBnDigits(String(idx + 1).padStart(2, '0'));
                return (
                  <article
                    key={item.id}
                    className="nyt-rule-dotted group flex items-start gap-3 py-3.5 last:border-b-0"
                  >
                    <span
                      aria-hidden="true"
                      className="font-editorial w-6 shrink-0 pt-0.5 text-lg font-bold leading-none tabular-nums text-[#4B5563] dark:text-[#CBD5E1]"
                    >
                      {numLabel}
                    </span>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-bangla flex flex-wrap items-center gap-x-1.5 text-[11px] text-[var(--nyt-ink-secondary)]">
                        <span className="font-semibold text-[var(--nyt-editorial-blue-ink)]">
                          {displayCategory(item.category, lang)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatRelativeTime(item, lang)}</span>
                      </div>

                      <h3 className="font-editorial text-[14px] font-bold leading-snug text-[var(--nyt-ink-primary)]">
                        <button
                          type="button"
                          onClick={() => openArticle(item)}
                          className="text-left transition-colors group-hover:text-[var(--nyt-editorial-blue-ink)]"
                        >
                          {lang === 'en'
                            ? item.headlineEn || translatedMap[item.slug]?.headline || item.headline
                            : item.headline}
                        </button>
                      </h3>

                      <button
                        type="button"
                        onClick={() => onPlayArticle(item)}
                        className="font-bangla inline-flex min-h-[28px] items-center gap-1 text-[11px] font-medium text-[var(--nyt-ink-secondary)] transition-colors hover:text-[var(--nyt-editorial-blue-ink)]"
                      >
                        <AudioSmallIcon />
                        <span>
                          {lang === 'en'
                            ? formatDurationLabel(item.audioDurationLabel, lang)
                            : `শুনুন · ${formatDurationLabel(item.audioDurationLabel, lang)}`}
                        </span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </aside>
        </section>

        {/* Category Segmented Filter & Archive Grid (NYT/BBC clean typographic cards) */}
        <section
          id="sections-and-analysis"
          aria-label={lang === 'en' ? 'News by section' : 'বিভাগ অনুযায়ী সংবাদ'}
          className="cv-below-fold scroll-mt-16 mt-12 space-y-6 border-t-2 border-[var(--nyt-border-strong)] pt-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--nyt-border)] pb-4">
            <h2 className="font-bangla text-lg font-bold text-[var(--nyt-ink-primary)]">
              {lang === 'en' ? 'Sections & Analysis' : 'বিভাগীয় সংবাদ ও বিশ্লেষণ'}
            </h2>

            <div className="no-scrollbar flex items-center gap-1 overflow-x-auto rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-1">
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
            {filteredArchive.slice(0, visibleArchiveCount).map((article) => (
              <article
                key={article.id}
                className="cv-news-card group flex flex-col justify-between border border-[var(--nyt-border)] bg-[var(--nyt-surface)] transition-colors hover:border-[var(--nyt-border-strong)]"
              >
                <div>
                  <figure className="w-full">
                    <button
                      type="button"
                      onClick={() => openArticle(article)}
                      aria-label={article.headline}
                      className="relative block aspect-[3/2] w-full overflow-hidden border-b border-[var(--nyt-border)] bg-[#0A0F1A] text-left"
                    >
                      <SafeNewsImage
                        src={article.imageUrl}
                        alt={article.imageAlt || article.headline}
                        width={1200}
                        height={800}
                        targetWidth={460}
                        className="nyt-photojournalism h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                      />
                    </button>
                    <figcaption className="mt-2 px-4">
                      <span className="font-bangla nyt-credit-line block">
                        {article.photoCredit}
                      </span>
                    </figcaption>
                  </figure>

                    <div className="space-y-2.5 p-5">
                      <div className="font-bangla flex flex-wrap items-center gap-x-2 text-xs text-[var(--nyt-ink-secondary)]">
                        <span className="font-bold text-[var(--nyt-editorial-blue-ink)]">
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
                          {lang === 'en'
                            ? article.headlineEn || translatedMap[article.slug]?.headline || article.headline
                            : article.headline}
                        </button>
                      </h3>

                      <p className="font-bangla editorial-prose line-clamp-3 text-sm leading-relaxed text-[var(--nyt-ink-secondary)]">
                        {lang === 'en'
                          ? article.deckEn || translatedMap[article.slug]?.deck || article.deck
                          : article.deck}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[var(--nyt-border)] px-5 py-2.5 text-xs text-[var(--nyt-ink-secondary)]">
                    <span className="truncate font-medium text-[var(--nyt-ink-secondary)]">
                      {lang === 'en' ? 'Source:' : 'সূত্র:'} {article.sourceName}
                    </span>
                    <button
                      type="button"
                      onClick={() => onPlayArticle(article)}
                      className="font-bangla inline-flex min-h-[32px] items-center gap-1.5 font-semibold text-[var(--nyt-editorial-blue-ink)] whitespace-nowrap shrink-0 hover:underline"
                    >
                      <AudioBadgeIcon />
                      {formatDurationLabel(article.audioDurationLabel, lang)}
                    </button>
                  </div>
                </article>
              ))}
          </div>

          {filteredArchive.length > visibleArchiveCount && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleArchiveCount((n) => n + 12)}
                className="font-bangla min-h-[42px] rounded-sm border border-[var(--nyt-border-strong)] bg-[var(--nyt-surface)] px-6 py-2 text-xs font-semibold text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)]"
              >
                {lang === 'en'
                  ? `Load More Reports (${filteredArchive.length - visibleArchiveCount} remaining)`
                  : `আরও সংবাদ দেখুন (${toBnDigits(filteredArchive.length - visibleArchiveCount)}টি বাকি)`}
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Article Reader Modal (Zero shadow, 2px structural rule, 65ch AAA prose) */}
      {readingArticle && (() => {
        const modalStoredEn =
          readingArticle.headlineEn?.trim() &&
          readingArticle.headlineEn.trim() !== readingArticle.headline
            ? {
                headline: readingArticle.headlineEn.trim(),
                deck: readingArticle.deckEn?.trim() || '',
                bodyParagraphs: readingArticle.bodyParagraphsEn || [],
                provider: 'stored_bilingual',
              }
            : undefined;
        const modalTranslated =
          lang === 'en' && !showOriginalBn
            ? modalStoredEn ?? translatedMap[readingArticle.slug]
            : undefined;
        const modalHeadline = modalTranslated?.headline || readingArticle.headline;
        const modalDeck = modalTranslated?.deck || readingArticle.deck;
        const modalParagraphs =
          modalTranslated?.bodyParagraphs && modalTranslated.bodyParagraphs.length > 0
            ? modalTranslated.bodyParagraphs
            : readingArticle.bodyParagraphs;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={modalHeadline}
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
                  <span aria-hidden="true">·</span>
                  <span>{formatReadMinutes(readingArticle.readMinutes, lang)}</span>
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

              {lang === 'en' && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-l-2 border-[var(--nyt-editorial-blue)] bg-[var(--nyt-well)] px-3 py-2 text-xs text-[var(--nyt-ink-secondary)]">
                  <span>
                    {translationState === 'loading'
                      ? 'Translating full report to English...'
                      : modalTranslated
                        ? modalTranslated.provider === 'stored_bilingual'
                          ? 'English edition · Bilingual newsroom report'
                          : 'English edition · Translated from Bengali original'
                        : showOriginalBn
                          ? 'Showing original Bengali edition'
                          : 'English translation unavailable right now · Showing original Bengali'}
                  </span>
                  {(modalTranslated || showOriginalBn) && (
                    <button
                      type="button"
                      onClick={() => setShowOriginalBn((v) => !v)}
                      className="font-semibold text-[var(--nyt-editorial-blue-ink)] hover:underline"
                    >
                      {showOriginalBn ? 'Show English' : 'View original বাংলা'}
                    </button>
                  )}
                </div>
              )}

              <h2 className="font-editorial mt-6 text-2xl font-bold leading-snug text-[var(--nyt-ink-primary)]">
                {modalHeadline}
              </h2>

              <p className="font-bangla editorial-prose mt-4 text-base text-[var(--nyt-ink-secondary)]">
                {modalDeck}
              </p>

              <div className="mt-4">
                <ReaderUtilityBar
                  title={modalHeadline}
                  bodyText={modalParagraphs.join(' ')}
                  shareUrl={`https://banglar-voice-studio.vercel.app/news/${encodeURIComponent(readingArticle.slug)}`}
                  lang={lang}
                  fontSize={readerFontSize}
                  onChangeFontSize={handleFontSizeChange}
                  sticky={false}
                />
              </div>

              <figure className="mt-5 w-full">
                <div className="aspect-video w-full overflow-hidden border border-[var(--nyt-border)] bg-[#0A0F1A]">
                  <SafeNewsImage
                    src={readingArticle.imageUrl}
                    alt={readingArticle.imageAlt || readingArticle.headline}
                    width={readingArticle.imageWidth || 1280}
                    height={readingArticle.imageHeight || 720}
                    targetWidth={720}
                    priority={true}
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

              <div
                className={`font-bangla editorial-prose mt-6 max-w-[68ch] space-y-4 leading-[1.75] text-[var(--nyt-ink-primary)] ${readerBodySizeClass}`}
              >
                {modalParagraphs.length > 0 ? (
                  modalParagraphs.map((para, index) => (
                    <p key={index}>{para}</p>
                  ))
                ) : (
                  <p className="text-sm text-[var(--nyt-ink-secondary)]">
                    {lang === 'en'
                      ? 'Full report details are being finalized. Visit the verified source link below.'
                      : 'এই প্রতিবেদনের পূর্ণাঙ্গ বিবরণ এখনো প্রক্রিয়াধীন রয়েছে। মূল উৎস লিংকে গিয়ে বিস্তারিত পড়তে পারেন।'}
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
                  <span>
                    {lang === 'en' ? 'Verified source:' : 'যাচাইকৃত সূত্র:'} {readingArticle.sourceName}
                  </span>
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
                      {copiedSlug === readingArticle.slug
                        ? lang === 'en'
                          ? 'Link copied'
                          : 'লিংক কপি হয়েছে'
                        : lang === 'en'
                          ? 'Share link'
                          : 'শেয়ার লিংক'}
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
                    <span>
                      {lang === 'en'
                        ? `Listen (${formatDurationLabel(readingArticle.audioDurationLabel, lang)})`
                        : `অডিও শুনুন (${formatDurationLabel(readingArticle.audioDurationLabel, lang)})`}
                    </span>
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
                      <span>{lang === 'en' ? 'Create social card' : 'সোশ্যাল কার্ড তৈরি করুন'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
