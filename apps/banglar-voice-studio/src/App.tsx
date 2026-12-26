import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import type {
  EpaperEditionRecord,
  KillSwitchKey,
  YouTubeVideoRecord,
} from '../server/types';
import type { NewsArticle } from './data/newsroomData';
import { AudioMiniPlayer } from './components/AudioMiniPlayer';
import { PortalView } from './components/PortalView';
import type { LiveStreamInfo } from './components/PublicPortalExtras';

const EditorialDeskShell = lazy(() => import('./components/EditorialDeskShell'));
const PublicPortalExtras = lazy(() =>
  import('./components/PublicPortalExtras').then((m) => ({ default: m.PublicPortalExtras })),
);

const API_BASE = (import.meta.env.VITE_API_BASE_URL?.trim() || '').replace(/\/+$/, '');

type ThemeMode = 'light' | 'dark';
type LangMode = 'bn' | 'en';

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

export default function App() {
  const [isEditorialDesk] = useState<boolean>(isEditorialDeskRoute);
  const [routeSlug, setRouteSlug] = useState<string | null>(parseArticleSlugFromPath);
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

  const [publicArticles, setPublicArticles] = useState<NewsArticle[]>([]);
  const [isFeedLoading, setIsFeedLoading] = useState<boolean>(() => !isEditorialDeskRoute());
  const [videos, setVideos] = useState<YouTubeVideoRecord[]>([]);
  const [epaperEditions, setEpaperEditions] = useState<EpaperEditionRecord[]>([]);
  const [killSwitches, setKillSwitches] = useState<Partial<Record<KillSwitchKey, boolean>>>({
    tv_breaking_banner_override: true,
    emergency_broadcast_freeze: false,
  });

  const [activeAudioArticle, setActiveAudioArticle] = useState<NewsArticle | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [audioPlaySignal, setAudioPlaySignal] = useState(0);
  const [liveStream, setLiveStream] = useState<LiveStreamInfo | null>(null);
  const [isLiveDockOpen, setIsLiveDockOpen] = useState(false);
  const lastHomeScrollY = useRef<number>(0);
  const pendingSectionId = useRef<string | null>(null);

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

  useEffect(() => {
    if (isEditorialDesk) return;
    let active = true;
    const win = window as unknown as { __BV_FEED_PROMISE__?: Promise<any> | null };
    const preloaded = win.__BV_FEED_PROMISE__;
    win.__BV_FEED_PROMISE__ = null;
    const feedPromise =
      preloaded && typeof preloaded.then === 'function'
        ? preloaded.then((d) => d ?? fetch(`${API_BASE}/api/public/feed`).then((r) => (r.ok ? r.json() : null)))
        : fetch(`${API_BASE}/api/public/feed`).then((res) => (res.ok ? res.json() : null));

    feedPromise
      .then((data) => {
        if (!active || !data) return;
        const rawList = Array.isArray(data.articles) && data.articles.length > 0
          ? data.articles
          : Array.isArray(data.items) && data.items.length > 0
          ? data.items.map((it: any) => {
              const bodyText = String(it.bodyBn || it.content_text || it.content || '');
              const image = String(it.imageUrl || it.image || it.featured_image || it.thumbnail_url || '');
              const articleSlug = String(it.slug || (typeof it.url === 'string' ? it.url.split('/news/').pop()?.split(/[?#]/)[0] : '') || it.id || '');
              return {
                ...it,
                id: String(it.id || articleSlug),
                slug: decodeURIComponent(articleSlug),
                headline: it.headline || it.title || it.title_bn || it.headline_bn || 'বাংলার ভয়েস সংবাদ',
                headlineBn: it.headlineBn || it.title_bn || it.title || '',
                deck: it.deck || it.summary || it.excerpt_bn || bodyText.slice(0, 240),
                summaryBn: it.summaryBn || it.summary || it.excerpt_bn || bodyText.slice(0, 240),
                bodyBn: bodyText,
                bodyParagraphs: Array.isArray(it.bodyParagraphs) ? it.bodyParagraphs : bodyText.split(/\n+/).map((p: string) => p.trim()).filter(Boolean),
                imageUrl: image.startsWith('https://') ? image : '',
                imageAlt: it.image_alt || it.imageAlt || it.title || '',
                publishedAt: it.publishedAt || it.date_published || it.published_at || '',
                publishedLabel: it.publishedLabel || '',
                category: it.category || (Array.isArray(it.tags) && it.tags[0]) || 'জাতীয়',
                sourceName: Array.isArray(it.authors) ? it.authors[0]?.name || '' : (it.source_name || ''),
                sourceUrl: it.source_url || '',
              };
            })
          : [];
        const seedIds = new Set([
          'dhaka-metro-corridor-2026',
          'geneva-digital-trade-2026',
          'edge-ai-bangla-newsroom-2026',
          'chittagong-port-record-2026'
        ]);
        const realOnly = rawList.filter((a: any) => !seedIds.has(a.id));
        const candidateArticles = realOnly.length > 0 ? realOnly : rawList;
        const banglaOnly = candidateArticles
          .filter((a: any) => /[\u0980-\u09FF]/.test(String(a.headline || '')))
          .map((a: any) => ({
            ...a,
            publishedAt: a.publishedAt || a.date_published || a.published_at || undefined,
            imageUrl:
              typeof a.imageUrl === 'string' && /\/api\/brand-card(?:\?|$|\/)/i.test(a.imageUrl)
                ? ''
                : a.imageUrl,
          }));
        if (banglaOnly.length > 0) {
          setPublicArticles(banglaOnly);
        }
        if (Array.isArray(data.videos)) {
          setVideos(data.videos);
        }
        if (Array.isArray(data.epaperEditions)) {
          setEpaperEditions(data.epaperEditions);
        }
        if (data.liveStream && typeof data.liveStream === 'object') {
          setLiveStream(data.liveStream as LiveStreamInfo);
        }
        if (data.killSwitches) {
          setKillSwitches(data.killSwitches);
        }
      })
      .catch(() => {
        // Fallback to empty/error state cleanly
      })
      .finally(() => {
        if (active) setIsFeedLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isEditorialDesk]);

  // Lightweight 30s breaking-news / kill-switch live ticker refresh
  useEffect(() => {
    if (isEditorialDesk) return;
    let active = true;
    const pollLive = () => {
      fetch(`${API_BASE}/api/public/live.json`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!active || !data) return;
          if (typeof data.bannerOverride === 'boolean' || typeof data.emergencyFreeze === 'boolean') {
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
      setRouteSlug(parseArticleSlugFromPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isEditorialDesk]);

  useEffect(() => {
    if (isEditorialDesk || !routeSlug) return;
    const already = publicArticles.find((a) => a.slug === routeSlug || a.id === routeSlug);
    if (already) {
      document.title = `${already.headline} — বাংলার ভয়েস (Banglar Voice)`;
      return;
    }
    let active = true;
    fetch(`${API_BASE}/api/public/articles/${encodeURIComponent(routeSlug)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.article) return;
        const fetched = data.article as NewsArticle;
        document.title = `${fetched.headline} — বাংলার ভয়েস (Banglar Voice)`;
        setPublicArticles((prev) =>
          prev.some((a) => a.id === fetched.id) ? prev : [fetched, ...prev],
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isEditorialDesk, routeSlug, publicArticles]);

  const handleNavigateArticle = useCallback((article: NewsArticle | null, sectionId?: string) => {
    if (article) {
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/news/')) {
        lastHomeScrollY.current = window.scrollY || 0;
      }
      const targetUrl = `/news/${encodeURIComponent(article.slug)}`;
      window.history.pushState({ slug: article.slug }, '', targetUrl);
      setRouteSlug(article.slug);
      document.title = `${article.headline} — বাংলার ভয়েস (Banglar Voice)`;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const hashTarget = sectionId || pendingSectionId.current;
    pendingSectionId.current = null;
    window.history.pushState({}, '', hashTarget ? `/#${hashTarget}` : '/');
    setRouteSlug(null);
    document.title =
      lang === 'en'
        ? 'Banglar Voice | Automated Bangla & English Newsroom'
        : 'বাংলার ভয়েস (Banglar Voice) | AI Automated Bangla Newsroom';

    if (hashTarget) {
      window.setTimeout(() => {
        const el = document.getElementById(hashTarget);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 60);
    } else if (lastHomeScrollY.current > 0) {
      const restoreY = lastHomeScrollY.current;
      lastHomeScrollY.current = 0;
      window.setTimeout(() => {
        window.scrollTo({ top: restoreY, behavior: 'instant' as ScrollBehavior });
      }, 40);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [lang]);

  const handleSectionLinkClick = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>, sectionId: string) => {
      if (routeSlug) {
        e.preventDefault();
        handleNavigateArticle(null, sectionId);
      } else {
        const el = document.getElementById(sectionId);
        if (el) {
          e.preventDefault();
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          window.history.replaceState({}, '', `/#${sectionId}`);
        }
      }
    },
    [routeSlug, handleNavigateArticle],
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

      {/* Strict 3-Zone Public Reader Header (ZERO links/tabs to Reporter, Studio, Admin, TV, or /editorial-desk) */}
      <header
        role="banner"
        className="sticky top-0 z-40 border-b border-[var(--nyt-border)] bg-[var(--nyt-canvas)]"
      >
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-3 px-4 sm:h-16 sm:px-6 lg:gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              handleNavigateArticle(null);
            }}
            className="font-editorial flex items-baseline gap-2 text-lg font-bold tracking-tight text-[var(--nyt-ink-primary)] whitespace-nowrap shrink-0 sm:text-2xl"
          >
            <span>{lang === 'en' ? 'Banglar Voice' : 'বাংলার ভয়েস'}</span>
            <span className="hidden text-[10px] font-semibold tracking-widest text-[var(--nyt-signal-red-ink)] uppercase sm:inline">
              {lang === 'en' ? '24 News' : '২৪ নিউজ'}
            </span>
          </a>

          <nav
            aria-label={lang === 'en' ? 'Primary sections' : 'প্রধান বিভাগসমূহ'}
            className="font-bangla hidden items-center gap-6 text-sm font-medium md:flex"
          >
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                handleNavigateArticle(null);
              }}
              className="min-h-[44px] py-2.5 text-[var(--nyt-ink-primary)] hover:text-[var(--nyt-editorial-blue-ink)]"
            >
              {lang === 'en' ? 'Home' : 'প্রচ্ছদ'}
            </a>
            <a
              href="#unified-archive-search"
              onClick={(e) => handleSectionLinkClick(e, 'unified-archive-search')}
              className="min-h-[44px] py-2.5 text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]"
            >
              {lang === 'en' ? 'Archive Search' : 'আর্কাইভ অনুসন্ধান'}
            </a>
            <a
              href="#youtube-video-hub"
              onClick={(e) => handleSectionLinkClick(e, 'youtube-video-hub')}
              className="min-h-[44px] py-2.5 text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]"
            >
              {lang === 'en' ? 'Video Hub' : 'ভিডিও হাব'}
            </a>
            <a
              href="#epaper-and-assistant"
              onClick={(e) => handleSectionLinkClick(e, 'epaper-and-assistant')}
              className="min-h-[44px] py-2.5 text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]"
            >
              {lang === 'en' ? 'e-Paper' : 'ই-পেপার'}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label={lang === 'en' ? 'Language selector' : 'ভাষা নির্বাচন'}
              data-testid="lang-toggle"
              className="inline-flex min-h-[38px] items-center rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-0.5"
            >
              <button
                type="button"
                onClick={() => setLang('bn')}
                aria-pressed={lang === 'bn'}
                className={`font-bangla min-h-[32px] rounded-sm px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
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
                className={`min-h-[32px] rounded-sm px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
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
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-3 py-1.5 text-xs font-medium text-[var(--nyt-ink-primary)] whitespace-nowrap shrink-0 transition-colors hover:border-[var(--nyt-border-strong)]"
            >
              {theme === 'light' ? (
                <>
                  <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {lang === 'en' ? 'Dark' : 'ডার্ক'}
                  </span>
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {lang === 'en' ? 'Light' : 'লাইট'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <nav
        aria-label={lang === 'en' ? 'Mobile sections' : 'মোবাইল বিভাগসমূহ'}
        className="font-bangla border-b border-[var(--nyt-border)] bg-[var(--nyt-well)] px-4 py-1.5 md:hidden"
      >
        <div className="grid grid-cols-4 gap-1 text-center text-xs font-medium">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              lastHomeScrollY.current = 0;
              handleNavigateArticle(null);
            }}
            className="flex min-h-[40px] items-center justify-center border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-1 font-semibold text-[var(--nyt-ink-primary)] whitespace-nowrap"
          >
            {lang === 'en' ? 'Home' : 'প্রচ্ছদ'}
          </a>
          <a
            href="#unified-archive-search"
            onClick={(e) => handleSectionLinkClick(e, 'unified-archive-search')}
            className="flex min-h-[40px] items-center justify-center px-1 text-[var(--nyt-ink-secondary)] whitespace-nowrap"
          >
            {lang === 'en' ? 'Search' : 'অনুসন্ধান'}
          </a>
          <a
            href="#youtube-video-hub"
            onClick={(e) => handleSectionLinkClick(e, 'youtube-video-hub')}
            className="flex min-h-[40px] items-center justify-center px-1 text-[var(--nyt-ink-secondary)] whitespace-nowrap"
          >
            {lang === 'en' ? 'Video' : 'ভিডিও হাব'}
          </a>
          <a
            href="#epaper-and-assistant"
            onClick={(e) => handleSectionLinkClick(e, 'epaper-and-assistant')}
            className="flex min-h-[40px] items-center justify-center px-1 text-[var(--nyt-ink-secondary)] whitespace-nowrap"
          >
            {lang === 'en' ? 'e-Paper' : 'ই-পেপার'}
          </a>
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
        <PortalView
          livePackages={[]}
          publicArticles={publicArticles}
          isLoading={isFeedLoading}
          publicMode={true}
          lang={lang}
          activeArticleSlug={routeSlug}
          onNavigateArticle={handleNavigateArticle}
          activeAudioId={activeAudioArticle?.id ?? null}
          isAudioPlaying={isAudioPlaying}
          breakingOverride={killSwitches.tv_breaking_banner_override ?? true}
          freezeActive={Boolean(killSwitches.emergency_broadcast_freeze)}
          onPlayArticle={handlePlayArticle}
          onOpenInStudio={() => {}}
        />

        <Suspense fallback={<div data-surface="reader" className="mt-12 min-h-[480px]" aria-hidden="true" />}>
          <PublicPortalExtras
            articles={publicArticles}
            videos={videos}
            epaperEditions={epaperEditions}
            liveStream={liveStream}
            lang={lang}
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

      {/* Persistent Bottom Broadcast Audio / Live TV Mini Player */}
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
    </div>
  );
}
