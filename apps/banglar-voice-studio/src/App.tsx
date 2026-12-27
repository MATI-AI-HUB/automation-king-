import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Moon, RefreshCw, Sun, X } from 'lucide-react';
import type {
  EpaperEditionRecord,
  KillSwitchKey,
  YouTubeVideoRecord,
} from '../server/types';
import type { NewsArticle } from './data/newsroomData';
import { PortalView } from './components/PortalView';
import type { LiveStreamInfo } from './components/PublicPortalExtras';

const EditorialDeskShell = lazy(() => import('./components/EditorialDeskShell'));
const PublicPortalExtras = lazy(() =>
  import('./components/PublicPortalExtras').then((m) => ({ default: m.PublicPortalExtras })),
);
const AudioMiniPlayer = lazy(() =>
  import('./components/AudioMiniPlayer').then((m) => ({ default: m.AudioMiniPlayer })),
);

const API_BASE = (import.meta.env.VITE_API_BASE_URL?.trim() || '').replace(/\/+$/, '');
const SITE_ORIGIN = 'https://banglar-voice-studio.vercel.app';
const SWR_FEED_KEY = 'bv_swr_feed_v1';
const ARTICLE_JSONLD_ID = 'bv-article-jsonld';

const SEED_ARTICLE_IDS = new Set([
  'dhaka-metro-corridor-2026',
  'geneva-digital-trade-2026',
  'edge-ai-bangla-newsroom-2026',
  'chittagong-port-record-2026',
]);

type ThemeMode = 'light' | 'dark';
type LangMode = 'bn' | 'en';

interface SwrFeedCache {
  savedAt: number;
  articles: NewsArticle[];
  videos: YouTubeVideoRecord[];
  epaperEditions: EpaperEditionRecord[];
  liveStream: LiveStreamInfo | null;
  killSwitches: Partial<Record<KillSwitchKey, boolean>>;
}

export type NavTabId =
  | 'all'
  | 'video'
  | 'epaper'
  | 'জাতীয়'
  | 'বাংলাদেশ'
  | 'রাজনীতি'
  | 'আন্তর্জাতিক'
  | 'অর্থনীতি'
  | 'বাণিজ্য'
  | 'খেলাধুলা'
  | 'প্রযুক্তি'
  | 'বিনোদন'
  | 'বিজ্ঞান'
  | 'স্বাস্থ্য'
  | 'জলবায়ু'
  | (string & {});

interface SectionNavItem {
  id: string;
  labelBn: string;
  labelEn: string;
  kind: 'all' | 'category' | 'video' | 'epaper';
  tab: NavTabId;
}

const MASTHEAD_SECTIONS: readonly SectionNavItem[] = [
  { id: 'latest', labelBn: 'সর্বশেষ', labelEn: 'Latest', kind: 'all', tab: 'all' },
  { id: 'national', labelBn: 'জাতীয়', labelEn: 'National', kind: 'category', tab: 'জাতীয়' },
  { id: 'politics', labelBn: 'রাজনীতি', labelEn: 'Politics', kind: 'category', tab: 'রাজনীতি' },
  { id: 'international', labelBn: 'আন্তর্জাতিক', labelEn: 'International', kind: 'category', tab: 'আন্তর্জাতিক' },
  { id: 'economy', labelBn: 'অর্থনীতি', labelEn: 'Economy', kind: 'category', tab: 'অর্থনীতি' },
  { id: 'sports', labelBn: 'খেলা', labelEn: 'Sports', kind: 'category', tab: 'খেলাধুলা' },
  { id: 'tech', labelBn: 'প্রযুক্তি', labelEn: 'Tech', kind: 'category', tab: 'প্রযুক্তি' },
  { id: 'entertainment', labelBn: 'বিনোদন', labelEn: 'Culture', kind: 'category', tab: 'বিনোদন' },
  { id: 'video', labelBn: 'ভিডিও', labelEn: 'Video', kind: 'video', tab: 'video' },
  { id: 'epaper', labelBn: 'ই-পেপার', labelEn: 'e-Paper', kind: 'epaper', tab: 'epaper' },
];

const SECTION_ID_TO_TAB: Record<string, NavTabId> = {
  latest: 'all',
  all: 'all',
  national: 'জাতীয়',
  bangladesh: 'বাংলাদেশ',
  politics: 'রাজনীতি',
  international: 'আন্তর্জাতিক',
  economy: 'অর্থনীতি',
  business: 'বাণিজ্য',
  sports: 'খেলাধুলা',
  tech: 'প্রযুক্তি',
  entertainment: 'বিনোদন',
  science: 'বিজ্ঞান',
  health: 'স্বাস্থ্য',
  climate: 'জলবায়ু',
  video: 'video',
  epaper: 'epaper',
};

const TAB_TO_SECTION_ID: Record<string, string> = {
  জাতীয়: 'national',
  বাংলাদেশ: 'bangladesh',
  রাজনীতি: 'politics',
  আন্তর্জাতিক: 'international',
  অর্থনীতি: 'economy',
  বাণিজ্য: 'business',
  খেলাধুলা: 'sports',
  প্রযুক্তি: 'tech',
  বিনোদন: 'entertainment',
  বিজ্ঞান: 'science',
  স্বাস্থ্য: 'health',
  জলবায়ু: 'climate',
  video: 'video',
  epaper: 'epaper',
};

function tabToUrl(tab: NavTabId): string {
  if (tab === 'all') return '/';
  const sectionId = TAB_TO_SECTION_ID[tab];
  return sectionId ? `/?section=${encodeURIComponent(sectionId)}` : `/?section=${encodeURIComponent(tab)}`;
}

function parseNavTabFromLocation(): NavTabId {
  if (typeof window === 'undefined') return 'all';
  const params = new URLSearchParams(window.location.search);
  const rawSection = (params.get('section') || '').trim();
  if (rawSection) {
    const lower = rawSection.toLowerCase();
    if (SECTION_ID_TO_TAB[lower]) return SECTION_ID_TO_TAB[lower];
    if (MASTHEAD_SECTIONS.some((s) => s.tab === rawSection)) return rawSection;
    if (rawSection === 'খেলা') return 'খেলাধুলা';
    return rawSection;
  }
  const hash = (window.location.hash || '').replace(/^#/, '');
  if (hash === 'youtube-video-hub') return 'video';
  if (hash === 'epaper-and-assistant') return 'epaper';
  return 'all';
}

function isEditorialDeskRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname;
  return p === '/editorial-desk' || p.startsWith('/editorial-desk/');
}

function parseArticleSlugFromPath(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/news\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function normalizeFeedArticles(data: any): NewsArticle[] {
  const rawList =
    Array.isArray(data?.articles) && data.articles.length > 0
      ? data.articles
      : Array.isArray(data?.items) && data.items.length > 0
        ? data.items.map((it: any) => {
            const bodyText = String(it.bodyBn || it.content_text || it.content || '');
            const image = String(
              it.imageUrl || it.image || it.featured_image || it.thumbnail_url || '',
            );
            const articleSlug = String(
              it.slug ||
                (typeof it.url === 'string'
                  ? it.url.split('/news/').pop()?.split(/[?#]/)[0]
                  : '') ||
                it.id ||
                '',
            );
            return {
              ...it,
              id: String(it.id || articleSlug),
              slug: decodeURIComponent(articleSlug),
              headline:
                it.headline || it.title || it.title_bn || it.headline_bn || 'বাংলার ভয়েস সংবাদ',
              headlineBn: it.headlineBn || it.title_bn || it.title || '',
              deck: it.deck || it.summary || it.excerpt_bn || bodyText.slice(0, 240),
              summaryBn: it.summaryBn || it.summary || it.excerpt_bn || bodyText.slice(0, 240),
              bodyBn: bodyText,
              bodyParagraphs: Array.isArray(it.bodyParagraphs)
                ? it.bodyParagraphs
                : bodyText
                    .split(/\n+/)
                    .map((p: string) => p.trim())
                    .filter(Boolean),
              imageUrl: image.startsWith('https://') ? image : '',
              imageAlt: it.image_alt || it.imageAlt || it.title || '',
              publishedAt: it.publishedAt || it.date_published || it.published_at || '',
              publishedLabel: it.publishedLabel || '',
              category: it.category || (Array.isArray(it.tags) && it.tags[0]) || 'জাতীয়',
              sourceName: Array.isArray(it.authors)
                ? it.authors[0]?.name || ''
                : it.source_name || '',
              sourceUrl: it.source_url || '',
            };
          })
        : [];

  const realOnly = rawList.filter((a: any) => !SEED_ARTICLE_IDS.has(a.id));
  const candidateArticles = realOnly.length > 0 ? realOnly : rawList;
  return candidateArticles
    .filter((a: any) => String(a.headline || '').trim().length > 0)
    .map((a: any) => ({
      ...a,
      publishedAt: a.publishedAt || a.date_published || a.published_at || undefined,
      imageUrl:
        typeof a.imageUrl === 'string' && /\/api\/brand-card(?:\?|$|\/)/i.test(a.imageUrl)
          ? ''
          : a.imageUrl,
    }));
}

function readSwrCache(): SwrFeedCache | null {
  if (typeof window === 'undefined' || isEditorialDeskRoute()) return null;
  try {
    const raw = localStorage.getItem(SWR_FEED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SwrFeedCache>;
    if (!parsed || !Array.isArray(parsed.articles) || parsed.articles.length === 0) {
      return null;
    }
    const clean = parsed.articles.filter(
      (a) => a && !SEED_ARTICLE_IDS.has(a.id) && String(a.headline || '').trim().length > 0,
    );
    if (clean.length === 0) return null;
    return {
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      articles: clean,
      videos: Array.isArray(parsed.videos) ? parsed.videos : [],
      epaperEditions: Array.isArray(parsed.epaperEditions) ? parsed.epaperEditions : [],
      liveStream: parsed.liveStream && typeof parsed.liveStream === 'object' ? parsed.liveStream : null,
      killSwitches: parsed.killSwitches && typeof parsed.killSwitches === 'object' ? parsed.killSwitches : {},
    };
  } catch {
    return null;
  }
}

function writeSwrCache(payload: SwrFeedCache): void {
  try {
    const compact: SwrFeedCache = {
      ...payload,
      articles: payload.articles.slice(0, 30),
    };
    localStorage.setItem(SWR_FEED_KEY, JSON.stringify(compact));
  } catch {
    // Storage quota full or private browsing — skip silently
  }
}

function fetchFeedWithTimeout(url: string, timeoutMs = 12000): Promise<any | null> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller
    ? window.setTimeout(() => controller.abort(), timeoutMs)
    : null;
  return fetch(url, {
    headers: { Accept: 'application/json' },
    signal: controller?.signal,
  })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null)
    .finally(() => {
      if (timer !== null) window.clearTimeout(timer);
    });
}

function setMetaContent(selector: string, content: string): void {
  const el = document.querySelector<HTMLMetaElement>(selector);
  if (el) el.setAttribute('content', content);
}

function updateSeoHead(article: NewsArticle | null, lang: LangMode): void {
  if (typeof document === 'undefined') return;
  const canonicalEl = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  const existingLd = document.getElementById(ARTICLE_JSONLD_ID);

  if (article) {
    const url = `${SITE_ORIGIN}/news/${encodeURIComponent(article.slug)}`;
    const title = `${article.headline} — বাংলার ভয়েস (Banglar Voice)`;
    const description = (article.deck || article.headline).slice(0, 200);
    document.title = title;
    if (canonicalEl) canonicalEl.setAttribute('href', url);
    setMetaContent('meta[name="description"]', description);
    setMetaContent('meta[property="og:title"]', title);
    setMetaContent('meta[property="og:description"]', description);
    setMetaContent('meta[property="og:url"]', url);
    setMetaContent('meta[property="og:type"]', 'article');

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: article.headline,
      description,
      inLanguage: 'bn',
      mainEntityOfPage: { '@type': 'WebPage', '@id': url },
      url,
      ...(article.imageUrl ? { image: [article.imageUrl] } : {}),
      ...(article.publishedAt ? { datePublished: article.publishedAt, dateModified: article.publishedAt } : {}),
      author: {
        '@type': 'Organization',
        name: article.sourceName || 'বাংলার ভয়েস ডেস্ক',
      },
      publisher: {
        '@type': 'NewsMediaOrganization',
        name: 'বাংলার ভয়েস (Banglar Voice 24News)',
        url: SITE_ORIGIN,
      },
    };
    const script = (existingLd as HTMLScriptElement | null) ?? document.createElement('script');
    script.id = ARTICLE_JSONLD_ID;
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify(jsonLd);
    if (!existingLd) document.head.appendChild(script);
    return;
  }

  const homeTitle =
    lang === 'en'
      ? 'Banglar Voice 24News | Automated Bangla & English Newsroom'
      : 'বাংলার ভয়েস (Banglar Voice 24News) | সর্বাধুনিক বাংলা সংবাদ মাধ্যম';
  const homeDesc =
    'বাংলার ভয়েস ২৪ নিউজ — ঢাকা ও বিশ্বের সর্বশেষ যাচাইকৃত সংবাদ, ভিডিও বুলেটিন ও দৈনিক ই-পেপার।';
  document.title = homeTitle;
  if (canonicalEl) canonicalEl.setAttribute('href', `${SITE_ORIGIN}/`);
  setMetaContent('meta[name="description"]', homeDesc);
  setMetaContent('meta[property="og:title"]', homeTitle);
  setMetaContent('meta[property="og:description"]', homeDesc);
  setMetaContent('meta[property="og:url"]', `${SITE_ORIGIN}/`);
  setMetaContent('meta[property="og:type"]', 'website');
  if (existingLd) existingLd.remove();
}

export default function App() {
  const [isEditorialDesk] = useState<boolean>(isEditorialDeskRoute);
  const [routeSlug, setRouteSlug] = useState<string | null>(parseArticleSlugFromPath);
  const initialCache = useMemo(() => readSwrCache(), []);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search).get('theme');
      if (p === 'dark' || p === 'light') return p;
    }
    if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
      return 'dark';
    }
    return 'light';
  });
  const [lang, setLang] = useState<LangMode>(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('lang');
      if (q === 'en' || q === 'bn') return q;
      try {
        const saved = localStorage.getItem('bvai-lang');
        if (saved === 'en' || saved === 'bn') return saved;
      } catch {
        // Ignore storage errors
      }
    }
    return 'bn';
  });

  const [publicArticles, setPublicArticles] = useState<NewsArticle[]>(
    () => initialCache?.articles ?? [],
  );
  const [isFeedLoading, setIsFeedLoading] = useState<boolean>(
    () => !isEditorialDeskRoute() && !initialCache,
  );
  const [isFeedRevalidating, setIsFeedRevalidating] = useState(false);
  const [feedStaleBanner, setFeedStaleBanner] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [videos, setVideos] = useState<YouTubeVideoRecord[]>(() => initialCache?.videos ?? []);
  const [epaperEditions, setEpaperEditions] = useState<EpaperEditionRecord[]>(
    () => initialCache?.epaperEditions ?? [],
  );
  const [killSwitches, setKillSwitches] = useState<Partial<Record<KillSwitchKey, boolean>>>(() => ({
    tv_breaking_banner_override: true,
    emergency_broadcast_freeze: false,
    ...(initialCache?.killSwitches ?? {}),
  }));
  const [liveStream, setLiveStream] = useState<LiveStreamInfo | null>(
    () => initialCache?.liveStream ?? null,
  );

  const [activeNavTab, setActiveNavTab] = useState<NavTabId>(() =>
    parseArticleSlugFromPath() ? 'all' : parseNavTabFromLocation(),
  );
  const [selectedCategory, setSelectedCategory] = useState<string>(() => {
    const initialTab = parseArticleSlugFromPath() ? 'all' : parseNavTabFromLocation();
    return initialTab === 'all' || initialTab === 'video' || initialTab === 'epaper'
      ? 'সব'
      : initialTab;
  });

  const [activeAudioArticle, setActiveAudioArticle] = useState<NewsArticle | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [audioPlaySignal, setAudioPlaySignal] = useState(0);
  const [isLiveDockOpen, setIsLiveDockOpen] = useState(false);
  const hasCachedRef = useRef<boolean>(Boolean(initialCache?.articles.length));

  const liveDhakaDate = useMemo(() => {
    try {
      const formatted = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'bn-BD', {
        timeZone: 'Asia/Dhaka',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date());
      return lang === 'en'
        ? `${formatted} | Dhaka Edition`
        : `${formatted} | ঢাকা সংস্করণ`;
    } catch {
      return lang === 'en' ? 'Dhaka Edition' : 'ঢাকা সংস্করণ';
    }
  }, [lang]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('bvai-theme', theme);
    } catch {
      // Storage unavailable
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang === 'en' ? 'en' : 'bn';
    try {
      localStorage.setItem('bvai-lang', lang);
    } catch {
      // Storage unavailable
    }
  }, [lang]);

  const applyFeedPayload = useCallback((data: any): boolean => {
    if (!data) return false;
    const banglaOnly = normalizeFeedArticles(data);
    const nextVideos = Array.isArray(data.videos) ? (data.videos as YouTubeVideoRecord[]) : [];
    const nextEditions = Array.isArray(data.epaperEditions)
      ? (data.epaperEditions as EpaperEditionRecord[])
      : [];
    const nextLive =
      data.liveStream && typeof data.liveStream === 'object'
        ? (data.liveStream as LiveStreamInfo)
        : null;
    const nextSwitches =
      data.killSwitches && typeof data.killSwitches === 'object'
        ? (data.killSwitches as Partial<Record<KillSwitchKey, boolean>>)
        : {};

    if (banglaOnly.length > 0) {
      setPublicArticles(banglaOnly);
      hasCachedRef.current = true;
    }
    if (Array.isArray(data.videos)) setVideos(nextVideos);
    if (Array.isArray(data.epaperEditions)) setEpaperEditions(nextEditions);
    if (nextLive) setLiveStream(nextLive);
    if (data.killSwitches) setKillSwitches(nextSwitches);

    if (banglaOnly.length > 0) {
      writeSwrCache({
        savedAt: Date.now(),
        articles: banglaOnly,
        videos: nextVideos,
        epaperEditions: nextEditions,
        liveStream: nextLive,
        killSwitches: nextSwitches,
      });
      return true;
    }
    return false;
  }, []);

  const loadFeed = useCallback(
    async (usePreload: boolean) => {
      setIsFeedRevalidating(true);
      try {
        const win = window as unknown as { __BV_FEED_PROMISE__?: Promise<any> | null };
        let data: any = null;
        if (usePreload && win.__BV_FEED_PROMISE__) {
          const preloaded = win.__BV_FEED_PROMISE__;
          win.__BV_FEED_PROMISE__ = null;
          data = await preloaded;
        }
        if (!data) {
          data = await fetchFeedWithTimeout(`${API_BASE}/api/public/feed`, 12000);
        }
        const ok = applyFeedPayload(data);
        if (ok) {
          setFeedStaleBanner(false);
          setBannerDismissed(false);
        } else if (hasCachedRef.current) {
          setFeedStaleBanner(true);
        }
      } catch {
        if (hasCachedRef.current) {
          setFeedStaleBanner(true);
        }
      } finally {
        setIsFeedLoading(false);
        setIsFeedRevalidating(false);
      }
    },
    [applyFeedPayload],
  );

  useEffect(() => {
    if (isEditorialDesk) return;
    void loadFeed(true);
  }, [isEditorialDesk, loadFeed]);

  // Lightweight 30s breaking-news / kill-switch live ticker refresh
  useEffect(() => {
    if (isEditorialDesk) return;
    let active = true;
    const pollLive = () => {
      fetch(`${API_BASE}/api/public/live.json`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!active || !data) return;
          if (
            typeof data.bannerOverride === 'boolean' ||
            typeof data.emergencyFreeze === 'boolean'
          ) {
            setKillSwitches((prev) => ({
              ...prev,
              ...(typeof data.bannerOverride === 'boolean'
                ? { tv_breaking_banner_override: data.bannerOverride }
                : {}),
              ...(typeof data.emergencyFreeze === 'boolean'
                ? { emergency_broadcast_freeze: data.emergencyFreeze }
                : {}),
            }));
          }
        })
        .catch(() => {
          // Silent transient poll retry next tick
        });
    };
    const timer = window.setInterval(pollLive, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isEditorialDesk]);

  useEffect(() => {
    if (isEditorialDesk) return;
    const onPopState = () => {
      const nextSlug = parseArticleSlugFromPath();
      setRouteSlug(nextSlug);
      if (!nextSlug) {
        const nextTab = parseNavTabFromLocation();
        setActiveNavTab(nextTab);
        if (nextTab === 'all') {
          setSelectedCategory('সব');
        } else if (nextTab !== 'video' && nextTab !== 'epaper') {
          setSelectedCategory(nextTab);
        }
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isEditorialDesk]);

  useEffect(() => {
    if (isEditorialDesk) return;
    if (!routeSlug) {
      updateSeoHead(null, lang);
      return;
    }
    const already = publicArticles.find((a) => a.slug === routeSlug || a.id === routeSlug);
    if (already) {
      updateSeoHead(already, lang);
      return;
    }
    let active = true;
    fetch(`${API_BASE}/api/public/articles/${encodeURIComponent(routeSlug)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.article) return;
        const fetched = data.article as NewsArticle;
        updateSeoHead(fetched, lang);
        setPublicArticles((prev) =>
          prev.some((a) => a.id === fetched.id) ? prev : [fetched, ...prev],
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isEditorialDesk, routeSlug, publicArticles, lang]);

  const handleSwitchTab = useCallback(
    (nextTab: NavTabId, options?: { pushHistory?: boolean }) => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setRouteSlug(null);
      setActiveNavTab(nextTab);
      if (nextTab === 'all') {
        setSelectedCategory('সব');
      } else if (nextTab !== 'video' && nextTab !== 'epaper') {
        setSelectedCategory(nextTab);
      }
      updateSeoHead(null, lang);

      if (typeof window !== 'undefined') {
        const targetUrl = tabToUrl(nextTab);
        const currentUrl = `${window.location.pathname}${window.location.search}`;
        if ((options?.pushHistory ?? true) && (currentUrl !== targetUrl || window.location.hash)) {
          window.history.pushState({ navTab: nextTab }, '', targetUrl);
        }
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    },
    [lang],
  );

  const handleNavigateArticle = useCallback(
    (article: NewsArticle | null) => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (article) {
        const targetUrl = `/news/${encodeURIComponent(article.slug)}`;
        window.history.pushState({ slug: article.slug, navTab: activeNavTab }, '', targetUrl);
        setRouteSlug(article.slug);
        updateSeoHead(article, lang);
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        return;
      }

      handleSwitchTab(activeNavTab);
    },
    [lang, activeNavTab, handleSwitchTab],
  );

  // Guarantee instant scroll-to-top on direct/popstate article transitions
  useEffect(() => {
    if (isEditorialDesk) return;
    if (routeSlug) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }, [isEditorialDesk, routeSlug]);

  const handleMastheadSectionClick = useCallback(
    (item: SectionNavItem) => {
      handleSwitchTab(item.tab);
    },
    [handleSwitchTab],
  );

  const handlePlayArticle = useCallback((article: NewsArticle) => {
    setIsLiveDockOpen(false);
    setActiveAudioArticle(article);
    setIsAudioPlaying(true);
    setAudioPlaySignal((n) => n + 1);
  }, []);

  const handleVideoPlay = useCallback(() => {
    setIsAudioPlaying(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const handleNextAudio = useCallback(() => {
    if (publicArticles.length === 0) {
      setIsAudioPlaying(false);
      return;
    }
    setActiveAudioArticle((current) => {
      const pool = publicArticles;
      if (!current) return pool[0];
      const idx = pool.findIndex((a) => a.id === current.id);
      return pool[(idx + 1) % pool.length];
    });
    setIsAudioPlaying(true);
  }, [publicArticles]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const isLiveOrBreakingActive = Boolean(
    !killSwitches.emergency_broadcast_freeze &&
      (liveStream?.isLive || killSwitches.tv_breaking_banner_override),
  );

  if (isEditorialDesk) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-[var(--nyt-canvas)] text-xs font-semibold text-[var(--nyt-ink-secondary)]">
            Loading /editorial-desk...
          </div>
        }
      >
        <EditorialDeskShell theme={theme} onToggleTheme={toggleTheme} />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--nyt-canvas)] text-[var(--nyt-ink-primary)] transition-colors duration-200">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-4 focus:z-50 focus:border focus:border-[var(--nyt-border-strong)] focus:bg-[var(--nyt-canvas)] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-[var(--nyt-ink-primary)]"
      >
        {lang === 'en' ? 'Skip to main content' : 'মূল সংবাদে যান'}
      </a>

      {/* Dismissible SWR Offline / Slow Network Notice */}
      {feedStaleBanner && !bannerDismissed && (
        <div
          role="status"
          aria-live="polite"
          data-testid="swr-stale-banner"
          className="border-b border-[#D97706]/40 bg-[#FEF3C7] text-[#78350F] dark:border-[#FBBF24]/30 dark:bg-[#2E240E] dark:text-[#FDE68A]"
        >
          <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-4 py-2 text-xs sm:px-6">
            <span className="font-bangla font-medium">
              {lang === 'en'
                ? 'Slow network — showing latest saved news'
                : 'নেটওয়ার্ক ধীর — সর্বশেষ সংরক্ষিত সংবাদ দেখানো হচ্ছে'}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void loadFeed(false)}
                disabled={isFeedRevalidating}
                className="font-bangla inline-flex min-h-[32px] items-center gap-1.5 rounded-sm border border-current px-2.5 py-1 text-xs font-semibold hover:opacity-80 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isFeedRevalidating ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{lang === 'en' ? 'Reload' : 'পুনরায় লোড'}</span>
              </button>
              <button
                type="button"
                onClick={() => setBannerDismissed(true)}
                aria-label={lang === 'en' ? 'Dismiss notice' : 'বার্তা বন্ধ করুন'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-sm hover:opacity-75"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Flagship Broadsheet Masthead (scrolls naturally; sticky bar below stays compact) */}
      <div className="border-b border-[var(--nyt-border)] bg-[var(--nyt-canvas)]">
        {/* Top Edition Strip: BDT Date · Live Pulse (strictly real state) · Lang & Theme Controls */}
        <div className="border-b border-[var(--nyt-border)] bg-[var(--nyt-well)]">
          <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-2 px-4 py-1.5 sm:px-6">
            <div className="font-bangla flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-medium text-[var(--nyt-ink-secondary)] sm:text-xs">
              <span data-testid="live-masthead-date">{liveDhakaDate}</span>
              {isLiveOrBreakingActive && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => handleSwitchTab('video')}
                    className="inline-flex items-center gap-1.5 font-semibold text-[var(--nyt-signal-red-ink)] hover:underline"
                  >
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 rounded-full bg-[var(--nyt-signal-red)] animate-pulse"
                    />
                    <span>{lang === 'en' ? 'LIVE' : 'সরাসরি'}</span>
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div
                role="group"
                aria-label={lang === 'en' ? 'Language selector' : 'ভাষা নির্বাচন'}
                data-testid="lang-toggle"
                className="inline-flex items-center rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setLang('bn')}
                  aria-pressed={lang === 'bn'}
                  className={`font-bangla min-h-[28px] rounded-sm px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    lang === 'bn'
                      ? 'bg-[var(--nyt-ink-primary)] text-[var(--nyt-canvas)]'
                      : 'text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]'
                  }`}
                >
                  বাংলা
                </button>
                <button
                  type="button"
                  onClick={() => setLang('en')}
                  aria-pressed={lang === 'en'}
                  className={`min-h-[28px] rounded-sm px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    lang === 'en'
                      ? 'bg-[var(--nyt-ink-primary)] text-[var(--nyt-canvas)]'
                      : 'text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]'
                  }`}
                >
                  EN
                </button>
              </div>

              <button
                type="button"
                data-testid="theme-toggle"
                aria-pressed={theme === 'dark'}
                onClick={toggleTheme}
                aria-label={
                  theme === 'light'
                    ? lang === 'en'
                      ? 'Switch to Dark Edition'
                      : 'ডার্ক সংস্করণ চালু করুন'
                    : lang === 'en'
                      ? 'Switch to Light Edition'
                      : 'লাইট সংস্করণ চালু করুন'
                }
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--nyt-ink-primary)] whitespace-nowrap shrink-0 transition-colors hover:border-[var(--nyt-border-strong)]"
              >
                {theme === 'light' ? (
                  <>
                    <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">{lang === 'en' ? 'Dark' : 'ডার্ক'}</span>
                  </>
                ) : (
                  <>
                    <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">{lang === 'en' ? 'Light' : 'লাইট'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Broadsheet Wordmark Lockup */}
        <div className="mx-auto flex max-w-[1280px] flex-col items-center justify-center px-4 py-4 text-center sm:px-6 sm:py-5">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              handleSwitchTab('all');
            }}
            className="group inline-flex flex-col items-center gap-1 focus-visible:outline-2"
          >
            <span className="font-editorial text-3xl font-bold leading-none tracking-tight text-[var(--nyt-ink-primary)] sm:text-5xl">
              {lang === 'en' ? 'Banglar Voice' : 'বাংলার ভয়েস'}
            </span>
            <span className="font-bangla text-[11px] font-semibold tracking-[0.22em] text-[var(--nyt-signal-red-ink)] uppercase sm:text-xs">
              {lang === 'en' ? '24 News · Dhaka Digital Broadsheet' : '২৪ নিউজ · ঢাকা ডিজিটাল সংস্করণ'}
            </span>
          </a>
        </div>
      </div>

      {/* Sticky Compact Section Navigation Bar (<= 46px height; 44px touch targets) */}
      <nav
        role="navigation"
        aria-label={lang === 'en' ? 'Primary sections' : 'প্রধান বিভাগসমূহ'}
        className="sticky top-0 z-40 border-b-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)]/98 backdrop-blur-sm"
      >
        <div className="no-scrollbar mx-auto flex max-w-[1280px] items-center gap-1 overflow-x-auto px-3 sm:justify-center sm:gap-2 sm:px-6">
          {MASTHEAD_SECTIONS.map((item) => {
            const isActive = !routeSlug && activeNavTab === item.tab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleMastheadSectionClick(item)}
                aria-current={isActive ? 'page' : undefined}
                className={`font-bangla relative inline-flex min-h-[44px] shrink-0 items-center px-3 text-sm whitespace-nowrap transition-colors ${
                  isActive
                    ? 'font-bold text-[var(--nyt-ink-primary)]'
                    : 'font-medium text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]'
                }`}
              >
                <span>{lang === 'en' ? item.labelEn : item.labelBn}</span>
                <span
                  aria-hidden="true"
                  className={`absolute right-2 bottom-0 left-2 h-[2px] transition-opacity ${
                    isActive
                      ? 'bg-[var(--nyt-signal-red)] opacity-100'
                      : 'bg-[var(--nyt-border-strong)] opacity-0'
                  }`}
                />
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Public Editorial Reader Portal */}
      <main
        id="main-content"
        tabIndex={-1}
        className={`mx-auto max-w-[1280px] px-4 py-6 sm:px-6 sm:py-8 ${
          activeAudioArticle ? 'pb-24' : 'pb-12'
        }`}
      >
        {(routeSlug || (activeNavTab !== 'video' && activeNavTab !== 'epaper')) && (
          <PortalView
            livePackages={[]}
            publicArticles={publicArticles}
            isLoading={isFeedLoading}
            publicMode={true}
            lang={lang}
            activeNavTab={activeNavTab}
            selectedCategory={selectedCategory}
            onSelectCategory={(cat) => {
              const nextTab: NavTabId = cat === 'সব' ? 'all' : cat;
              handleSwitchTab(nextTab);
            }}
            onReturnHome={() => handleSwitchTab('all')}
            activeArticleSlug={routeSlug}
            onNavigateArticle={handleNavigateArticle}
            activeAudioId={activeAudioArticle?.id ?? null}
            isAudioPlaying={isAudioPlaying}
            breakingOverride={killSwitches.tv_breaking_banner_override ?? true}
            freezeActive={Boolean(killSwitches.emergency_broadcast_freeze)}
            onPlayArticle={handlePlayArticle}
            onOpenInStudio={() => {}}
            onRetryFeed={() => void loadFeed(false)}
          />
        )}

        {!routeSlug && (activeNavTab === 'all' || activeNavTab === 'video' || activeNavTab === 'epaper') && (
          <Suspense
            fallback={<div data-surface="reader" className="min-h-[420px]" aria-hidden="true" />}
          >
            <PublicPortalExtras
              articles={publicArticles}
              videos={videos}
              epaperEditions={epaperEditions}
              liveStream={liveStream}
              lang={lang}
              viewMode={
                activeNavTab === 'video'
                  ? 'video'
                  : activeNavTab === 'epaper'
                    ? 'epaper'
                    : 'all'
              }
              onReturnHome={() => handleSwitchTab('all')}
              onPlayArticle={handlePlayArticle}
              audioPlaySignal={audioPlaySignal}
              onVideoPlay={() => {
                setIsLiveDockOpen(false);
                handleVideoPlay();
              }}
              onOpenLiveDock={() => {
                setIsAudioPlaying(false);
                setActiveAudioArticle(null);
                setIsLiveDockOpen(true);
              }}
            />
          </Suspense>
        )}
      </main>

      {/* Top-Level Public Editorial Footer */}
      <footer
        role="contentinfo"
        className={`mx-auto max-w-[1280px] px-4 sm:px-6 ${
          activeAudioArticle ? 'pb-24' : 'pb-12'
        }`}
      >
        <div className="border-t-2 border-[var(--nyt-border-strong)] pt-8 text-xs text-[var(--nyt-ink-secondary)]">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <p className="font-editorial text-sm font-bold text-[var(--nyt-ink-primary)]">
                {lang === 'en' ? 'Banglar Voice · 24News' : 'বাংলার ভয়েস · ২৪ নিউজ'}
              </p>
              <p className="font-bangla text-[var(--nyt-ink-secondary)]">
                {lang === 'en'
                  ? 'Editorial & Technical Desk: contact@banglar-voice-studio.vercel.app'
                  : 'সম্পাদকীয় ও কারিগরি যোগাযোগ: contact@banglar-voice-studio.vercel.app'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[var(--nyt-ink-secondary)]">
              <span>banglar-voice-studio.vercel.app</span>
              <span aria-hidden="true">·</span>
              <span>
                {lang === 'en'
                  ? '© 2026 Banglar Voice Production House'
                  : '© ২০২৬ বাংলার ভয়েস প্রোডাকশন হাউস'}
              </span>
            </div>
          </div>
        </div>
      </footer>

      {/* Persistent Bottom Broadcast Audio / Live TV Mini Player (lazy-loaded on demand) */}
      {(activeAudioArticle || isLiveDockOpen) && (
        <Suspense fallback={null}>
          <AudioMiniPlayer
            article={activeAudioArticle}
            isPlaying={isAudioPlaying}
            liveStream={liveStream}
            isLiveDockOpen={isLiveDockOpen}
            lang={lang}
            onTogglePlay={() =>
              setIsAudioPlaying((prev) => {
                const next = !prev;
                if (next) setAudioPlaySignal((n) => n + 1);
                return next;
              })
            }
            onNext={handleNextAudio}
            onClose={() => {
              setIsAudioPlaying(false);
              setActiveAudioArticle(null);
            }}
            onOpenLiveDock={() => {
              setIsAudioPlaying(false);
              setActiveAudioArticle(null);
              setIsLiveDockOpen(true);
            }}
            onCloseLiveDock={() => setIsLiveDockOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
