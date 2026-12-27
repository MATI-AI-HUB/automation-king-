import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Headphones,
  Mail,
  Maximize2,
  MessageSquare,
  Play,
  Printer,
  Search,
  Send,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  EpaperEditionRecord,
  YouTubeVideoRecord,
} from '../../server/types';
import chittagongPortImg from '../assets/images/chittagong_port_dawn_1797377646183.jpg';
import dhakaSkylineImg from '../assets/images/dhaka_skyline_economy_1797377645183.jpg';
import globalSummitImg from '../assets/images/global_diplomacy_summit_1797377643813.jpg';
import aiLabImg from '../assets/images/semiconductor_ai_lab_1797377646859.jpg';
import type { NewsArticle } from '../data/newsroomData';
import { SafeNewsImage } from './SafeNewsImage';

export interface LiveStreamInfo {
  isLive: boolean;
  channelId: string | null;
  liveVideoId: string | null;
  title: string | null;
  embedUrl: string | null;
  channelUrl: string;
}

interface PublicPortalExtrasProps {
  articles: NewsArticle[];
  videos: YouTubeVideoRecord[];
  epaperEditions: EpaperEditionRecord[];
  liveStream?: LiveStreamInfo | null;
  lang?: 'bn' | 'en';
  viewMode?: 'all' | 'video' | 'epaper';
  onReturnHome?: () => void;
  onPlayArticle: (article: NewsArticle) => void;
  audioPlaySignal?: number;
  onVideoPlay?: () => void;
  onOpenLiveDock?: () => void;
}

const FALLBACK_POSTERS = [
  dhakaSkylineImg,
  chittagongPortImg,
  aiLabImg,
  globalSummitImg,
];

function formatEditionDateLabel(editionDate: string, lang: 'bn' | 'en'): string {
  if (!editionDate) return lang === 'en' ? 'Daily Edition' : 'দৈনিক সংস্করণ';
  const ms = Date.parse(`${editionDate}T06:00:00Z`);
  if (!Number.isFinite(ms)) return editionDate;
  try {
    return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'bn-BD', {
      timeZone: 'Asia/Dhaka',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(ms));
  } catch {
    return editionDate;
  }
}

export function PublicPortalExtras({
  articles,
  videos,
  epaperEditions,
  liveStream,
  lang = 'bn',
  viewMode = 'all',
  onReturnHome,
  onPlayArticle,
  audioPlaySignal = 0,
  onVideoPlay,
  onOpenLiveDock,
}: PublicPortalExtrasProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [unmaskedVideos, setUnmaskedVideos] = useState<Record<string, boolean>>({});
  const [liveUnmasked, setLiveUnmasked] = useState(false);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});
  const [failedEmbeds, setFailedEmbeds] = useState<Record<string, boolean>>({});
  const [showAllVideos, setShowAllVideos] = useState(false);
  const [selectedEditionId, setSelectedEditionId] = useState<string>('');
  const [epaperModalOpen, setEpaperModalOpen] = useState(false);
  const [epaperZoom, setEpaperZoom] = useState<100 | 125 | 150 | 200>(100);
  const [epaperPageIdx, setEpaperPageIdx] = useState(0);
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterStatus, setNewsletterStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [newsletterLoading, setNewsletterLoading] = useState(false);

  const [aiQuestion, setAiQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState<{
    answerBn: string;
    citations: Array<{ title: string; sourceName: string }>;
    remaining: number;
  } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  useEffect(() => {
    if (!epaperModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEpaperModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [epaperModalOpen]);

  useEffect(() => {
    if (audioPlaySignal > 0) {
      setUnmaskedVideos({});
    }
  }, [audioPlaySignal]);

  const activeArticles = articles;
  const activeVideos = useMemo(() => {
    const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
    const BLOCKED_YT_IDS = new Set(['dQw4w9WgXcQ', '00000000000', 'xxxxxxxxxxx']);
    const seenIds = new Set<string>();
    return videos
      .filter((raw) => {
        const ytId = String(raw.youtubeVideoId || '').trim();
        if (!YT_ID_RE.test(ytId) || BLOCKED_YT_IDS.has(ytId) || seenIds.has(ytId)) {
          return false;
        }
        seenIds.add(ytId);
        return true;
      })
      .map((raw) => {
        const v = raw as YouTubeVideoRecord & {
          title?: string;
          description?: string;
          publishedAt?: string;
          thumbnailUrl?: string;
          watchUrl?: string;
        };
        const titleBn = (v.titleBn || v.title || (lang === 'en' ? 'Banglar Voice Video Report' : 'বাংলার ভয়েস ভিডিও প্রতিবেদন')).trim();
        const rawDate = v.publishedAtLabel || v.publishedAt || v.createdAtUtc || '';
        let publishedAtLabel = rawDate;
        if (rawDate && /^\d{4}-\d{2}-\d{2}T/.test(rawDate)) {
          try {
            publishedAtLabel = `${new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'bn-BD', {
              timeZone: 'Asia/Dhaka',
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            }).format(new Date(rawDate))} · BST`;
          } catch {
            publishedAtLabel = rawDate.slice(0, 10);
          }
        }
        const ytId = String(v.youtubeVideoId).trim();
        // mqdefault.jpg is native 16:9 (no 4:3 black letterbox bars like hqdefault.jpg).
        const ytThumb = `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/mqdefault.jpg`;
        const rawDur = String(v.durationLabel || '').trim();
        const isFakeDefaultDur = !rawDur || rawDur === '০১:০০' || rawDur === '01:00';
        return {
          ...v,
          youtubeVideoId: ytId,
          titleBn,
          category: lang === 'en' ? 'Bangladesh' : v.category || 'সংবাদ বুলেটিন',
          durationLabel: isFakeDefaultDur ? (lang === 'en' ? 'Watch' : 'ভিডিও') : rawDur,
          screenLabelBn: lang === 'en' ? 'Video Report' : 'ভিডিও প্রতিবেদন',
          taslCredit: lang === 'en' ? 'Banglar Voice YouTube Channel' : 'বাংলার ভয়েস ইউটিউব চ্যানেল',
          publishedAtLabel: publishedAtLabel || (lang === 'en' ? 'Latest upload' : 'সর্বশেষ আপডেট'),
          thumbnailUrl: v.thumbnailUrl ? v.thumbnailUrl.replace('/hqdefault.jpg', '/mqdefault.jpg') : ytThumb,
        };
      });
  }, [videos, lang]);

  const activeEditions = useMemo(() => {
    return epaperEditions.map((ed) => {
      // STRICT DATE INTEGRITY: Only use articles published on the SAME date as the e-Paper edition.
      const sameDayArticles = activeArticles.filter((art) => {
        if (!art.publishedAt || !ed.editionDate) return false;
        return art.publishedAt.slice(0, 10) === ed.editionDate;
      });
      const hasSameDay = sameDayArticles.length > 0;
      const leadFallback = hasSameDay ? sameDayArticles[0] : null;
      const safeSections =
        Array.isArray(ed.sections) && ed.sections.length > 0
          ? ed.sections
          : hasSameDay
            ? sameDayArticles.slice(0, 4).map((art, i) => ({
                pageNumber: i + 1,
                sectionBn: i === 0 ? 'প্রথম পাতা' : art.category || 'বিশেষ প্রতিবেদন',
                headlineBn: art.headline,
                summaryBn: art.deck,
              }))
            : [];
      const cleanCover =
        ed.coverImageUrl && !/sample_dhaka\.jpg/i.test(ed.coverImageUrl)
          ? ed.coverImageUrl
          : leadFallback?.imageUrl || dhakaSkylineImg;
      const dateLabel = formatEditionDateLabel(ed.editionDate, lang);
      return {
        ...ed,
        editionLabelBn: ed.editionLabelBn?.trim() || dateLabel,
        leadHeadlineBn:
          ed.leadHeadlineBn?.trim() ||
          leadFallback?.headline ||
          (lang === 'en'
            ? `Archive Edition · ${dateLabel}`
            : `আর্কাইভ সংস্করণ · ${dateLabel}`),
        leadSummaryBn:
          ed.leadSummaryBn?.trim() ||
          leadFallback?.deck ||
          (lang === 'en'
            ? `No live same-day article snapshot was stored for ${dateLabel}. Use the live newsroom feed above for today's reports.`
            : `${dateLabel} তারিখের মুদ্রিত সংস্করণের শিরোনাম সংরক্ষিত হয়নি। সাম্প্রতিক সংবাদের জন্য উপরের লাইভ নিউজ ফিড দেখুন।`),
        coverImageUrl: cleanCover,
        taslCredit:
          ed.taslCredit?.trim() ||
          (lang === 'en'
            ? 'Banglar Voice Print Desk · Archive Cover'
            : 'বাংলার ভয়েস প্রিন্ট ডেস্ক · আর্কাইভ প্রচ্ছদ'),
        sections: safeSections,
      };
    });
  }, [epaperEditions, activeArticles, lang]);

  const selectedEdition =
    activeEditions.find((e) => e.id === selectedEditionId) ?? activeEditions[0] ?? null;

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    const matchedArticles = activeArticles.filter((a) =>
      `${a.headline} ${a.deck} ${a.category} ${a.sourceName}`.toLowerCase().includes(q),
    );
    const matchedVideos = activeVideos.filter((v) =>
      `${v.titleBn} ${v.category}`.toLowerCase().includes(q),
    );
    const matchedEditions = activeEditions.filter((e) =>
      `${e.editionLabelBn} ${e.leadHeadlineBn} ${e.leadSummaryBn}`.toLowerCase().includes(q),
    );
    return { matchedArticles, matchedVideos, matchedEditions };
  }, [searchQuery, activeArticles, activeVideos, activeEditions]);

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newsletterEmail.trim() || newsletterLoading) return;
    setNewsletterLoading(true);
    setNewsletterStatus(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/public/newsletter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newsletterEmail.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNewsletterStatus({ ok: false, message: data.error || 'নিবন্ধন সম্পন্ন হয়নি।' });
      } else {
        setNewsletterEmail('');
        setNewsletterStatus({
          ok: true,
          message: 'দৈনিক সকালের সংস্করণে আপনার ইমেইল সফলভাবে নিবন্ধিত হয়েছে।',
        });
      }
    } catch {
      setNewsletterStatus({ ok: false, message: 'নেটওয়ার্ক ত্রুটির কারণে নিবন্ধন ব্যর্থ হয়েছে।' });
    } finally {
      setNewsletterLoading(false);
    }
  };

  const handleAskAssistant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiQuestion.trim() || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await fetch('https://banglar-voice-api.onrender.com/api/public/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: aiQuestion.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAiError(data.error || 'তথ্য সহায়ক উত্তর প্রদান করতে পারেনি।');
      } else {
        setAiAnswer({
          answerBn: data.answerBn,
          citations: data.citations ?? [],
          remaining: Number(data.remaining ?? 0),
        });
      }
    } catch {
      setAiError('সংযোগ ত্রুটির কারণে তথ্য সহায়ক উত্তর পাওয়া যায়নি।');
    } finally {
      setAiLoading(false);
    }
  };

  const isFocusedVideo = viewMode === 'video';
  const isFocusedEpaper = viewMode === 'epaper';
  const showSearch = viewMode === 'all';
  const showVideoHub = viewMode === 'all' || isFocusedVideo;
  const showEpaper = viewMode === 'all' || isFocusedEpaper;
  const showSidebarWidgets = viewMode === 'all';

  return (
    <div
      data-surface="reader"
      className={
        viewMode === 'all'
          ? 'cv-below-fold mt-12 min-h-[480px] space-y-12'
          : 'space-y-6'
      }
    >
      {(isFocusedVideo || isFocusedEpaper) && onReturnHome && (
        <div>
          <button
            type="button"
            onClick={onReturnHome}
            className="font-bangla inline-flex min-h-[38px] items-center gap-1.5 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] px-3 py-1.5 text-xs font-semibold text-[var(--nyt-ink-primary)] transition-colors hover:border-[var(--nyt-border-strong)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{lang === 'en' ? 'Back to Home' : 'মূল পাতায় ফিরুন'}</span>
          </button>
        </div>
      )}

      {/* 1. Unified Archive Search */}
      {showSearch && (
      <section
        id="unified-archive-search"
        aria-label={lang === 'en' ? 'Unified archive search' : 'ইউনিফাইড আর্কাইভ অনুসন্ধান'}
        className="scroll-mt-20 space-y-4 border-t-2 border-[var(--nyt-border-strong)] pt-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-bangla text-lg font-bold text-[var(--nyt-ink-primary)]">
              {lang === 'en'
                ? 'Search News, Video & e-Paper Archive'
                : 'সংবাদ, ভিডিও ও ই-পেপার আর্কাইভ অনুসন্ধান'}
            </h2>
            <p className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
              {lang === 'en'
                ? 'Search verified reports, YouTube bulletins, and daily broadsheet editions together'
                : 'যাচাইকৃত প্রতিবেদন, ইউটিউব বুলেটিন এবং দৈনিক মুদ্রিত সংস্করণ একসঙ্গে খুঁজুন'}
            </p>
          </div>
          <form
            onSubmit={(e) => e.preventDefault()}
            className="flex w-full max-w-md items-center gap-2"
          >
            <label htmlFor="public-archive-search" className="sr-only">
              {lang === 'en' ? 'Search archive' : 'আর্কাইভ অনুসন্ধান'}
            </label>
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--nyt-ink-secondary)]"
                aria-hidden="true"
              />
              <input
                id="public-archive-search"
                data-testid="public-archive-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  lang === 'en'
                    ? 'Search headline, section, or topic...'
                    : 'শিরোনাম, বিভাগ বা বিষয় লিখুন...'
                }
                className="font-bangla min-h-[40px] w-full rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] pr-3 pl-9 text-xs text-[var(--nyt-ink-primary)] placeholder:text-[var(--nyt-ink-secondary)]"
              />
            </div>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="font-bangla min-h-[40px] rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] px-3 py-2 text-xs font-medium text-[var(--nyt-ink-primary)]"
              >
                {lang === 'en' ? 'Clear' : 'মুছুন'}
              </button>
            )}
          </form>
        </div>

        {searchResults && (
          <div className="space-y-4 border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-4">
            <p className="font-bangla text-xs font-semibold text-[var(--nyt-ink-primary)]">
              ফলাফল: {searchResults.matchedArticles.length}টি প্রতিবেদন ·{' '}
              {searchResults.matchedVideos.length}টি ভিডিও ·{' '}
              {searchResults.matchedEditions.length}টি ই-পেপার সংস্করণ
            </p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {searchResults.matchedArticles.slice(0, 4).map((item) => (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-3 border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] p-3"
                >
                  <div className="min-w-0 space-y-1">
                    <span className="font-bangla text-xs font-semibold text-[var(--nyt-editorial-blue-ink)]">
                      {item.category}
                    </span>
                    <p className="font-editorial text-sm font-bold text-[var(--nyt-ink-primary)]">
                      {item.headline}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onPlayArticle(item)}
                    aria-label={`${item.headline} শুনুন`}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border border-[var(--nyt-border)] text-[var(--nyt-editorial-blue-ink)] hover:bg-[var(--nyt-well)]"
                  >
                    <Headphones className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
      )}

      {/* 2. Adaptive Verified YouTube Video Hub (1 = Featured showcase, 2-4+ = Responsive grid) */}
      {showVideoHub && (
      <section
        id="youtube-video-hub"
        data-testid="public-youtube-hub"
        aria-label={lang === 'en' ? 'Verified YouTube Video Hub' : 'মাস্কড ইউটিউব ভিডিও হাব'}
        className={
          isFocusedVideo
            ? 'space-y-6 border-t-2 border-[var(--nyt-border-strong)] pt-5'
            : 'scroll-mt-20 space-y-6 border-t-2 border-[var(--nyt-border-strong)] pt-6'
        }
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--nyt-border)] pb-3">
          <h2 className="font-bangla text-lg font-bold text-[var(--nyt-ink-primary)]">
            {lang === 'en'
              ? 'Video Reports · Verified YouTube Hub'
              : 'ভিডিও প্রতিবেদন - যাচাইকৃত ইউটিউব হাব'}
          </h2>
          <a
            href="https://youtube.com/@banglarvoice-d6d6g"
            target="_blank"
            rel="noreferrer"
            className="font-bangla text-xs font-semibold text-[var(--nyt-editorial-blue-ink)] hover:underline"
          >
            {lang === 'en'
              ? `Banglar Voice YouTube Channel (${videos.length} video${videos.length === 1 ? '' : 's'}) ↗`
              : `বাংলার ভয়েস ইউটিউব চ্যানেল (${new Intl.NumberFormat('bn-BD').format(videos.length)}টি ভিডিও) ↗`}
          </a>
        </div>

        {liveStream && (
          <div className="overflow-hidden border border-[var(--nyt-border)] bg-[var(--nyt-surface)]">
            <div className="grid grid-cols-1 lg:grid-cols-12">
              <div className="relative aspect-video w-full bg-[#0A0F1A] lg:col-span-7 lg:border-r lg:border-[var(--nyt-border)]">
                {liveStream.isLive && liveStream.embedUrl && liveUnmasked ? (
                  failedEmbeds['__live__'] ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#0A0F1A] px-6 text-center text-white">
                      <p className="font-bangla text-sm font-semibold">
                        {lang === 'en'
                          ? 'Live embed is unavailable in this browser.'
                          : 'এই ব্রাউজারে সরাসরি এমবেড ভিডিও চালু করা যাচ্ছে না।'}
                      </p>
                      <a
                        href={liveStream.channelUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bangla inline-flex min-h-[40px] items-center rounded-sm bg-[var(--nyt-signal-red)] px-4 py-2 text-xs font-bold text-white"
                      >
                        {lang === 'en' ? 'Watch on YouTube ↗' : 'YouTube-এ দেখুন ↗'}
                      </a>
                    </div>
                  ) : (
                    <iframe
                      src={`${liveStream.embedUrl}${liveStream.embedUrl.includes('?') ? '&' : '?'}autoplay=1`}
                      title={liveStream.title || 'Banglar Voice Live TV'}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      onError={() =>
                        setFailedEmbeds((prev) => ({ ...prev, __live__: true }))
                      }
                      className="h-full w-full border-0"
                    />
                  )
                ) : liveStream.isLive && liveStream.embedUrl ? (
                  <button
                    type="button"
                    onClick={() => {
                      onVideoPlay?.();
                      setLiveUnmasked(true);
                    }}
                    className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0A0F1A] px-6 text-center text-white transition-colors hover:bg-[#12192A]"
                  >
                    <span className="inline-flex min-h-[44px] items-center gap-2 border border-white bg-[var(--nyt-signal-red)] px-4 py-2 text-xs font-bold tracking-wide text-white">
                      <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                      <span className="font-bangla">
                        {lang === 'en' ? 'Watch Live Broadcast' : 'সরাসরি সম্প্রচার দেখুন'}
                      </span>
                    </span>
                    <span className="font-bangla text-xs text-slate-300">
                      {liveStream.title ||
                        (lang === 'en'
                          ? 'Banglar Voice 24News · Official YouTube Live Hub'
                          : 'বাংলার ভয়েস ২৪ নিউজ · অফিশিয়াল ইউটিউব লাইভ হাব')}
                    </span>
                  </button>
                ) : (
                  <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden bg-[#0A0F1A] px-6 text-center text-white">
                    {activeVideos[0]?.youtubeVideoId && (
                      <SafeNewsImage
                        src={`https://i.ytimg.com/vi/${activeVideos[0].youtubeVideoId}/hqdefault.jpg`}
                        alt={activeVideos[0].titleBn || 'Latest broadcast bulletin'}
                        className="absolute inset-0 h-full w-full object-cover opacity-20"
                        fallbackClassName="absolute inset-0 h-full w-full object-cover opacity-25"
                      />
                    )}
                    <div className="relative z-10 flex flex-col items-center gap-2.5 rounded-sm bg-[#0A0F1A]/75 px-5 py-4 backdrop-blur-[2px]">
                      <span className="font-bangla border border-white/35 bg-black/70 px-3 py-1 text-[11px] font-semibold tracking-wide text-slate-100">
                        {lang === 'en' ? 'OFF AIR · STANDBY' : 'সম্প্রচার বিরতি · স্ট্যান্ডবাই'}
                      </span>
                      <p className="font-editorial max-w-sm text-base font-semibold leading-snug text-white">
                        {lang === 'en'
                          ? 'No live stream is broadcasting right now'
                          : 'এই মুহূর্তে কোনো সরাসরি সম্প্রচার চলছে না'}
                      </p>
                      <p className="font-bangla text-xs text-slate-200">
                        {lang === 'en'
                          ? 'Next bulletins air at 10 daily slots (08:00–23:45 BST).'
                          : 'প্রতিদিন ১০টি নির্ধারিত স্লটে (সকাল ০৮:০০–রাত ২৩:৪৫) বুলেটিন প্রচারিত হয়।'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
              <div className="flex flex-col justify-between gap-4 p-5 lg:col-span-5">
                <div className="space-y-2">
                  <p className="font-bangla text-xs font-bold tracking-wide text-[var(--nyt-signal-red-ink)]">
                    {liveStream.isLive
                      ? lang === 'en'
                        ? 'LIVE NOW · ON AIR'
                        : 'লাইভ · এখন সম্প্রচারিত'
                      : lang === 'en'
                        ? 'LIVE TV & BROADCAST HUB'
                        : 'লাইভ টিভি ও বুলেটিন হাব'}
                  </p>
                  <h3 className="font-editorial text-lg font-bold leading-snug text-[var(--nyt-ink-primary)]">
                    {liveStream.title ||
                      (lang === 'en'
                        ? 'Banglar Voice 24News Broadcast Hub'
                        : 'বাংলার ভয়েস ২৪ নিউজ ব্রডকাস্ট হাব')}
                  </h3>
                  <p className="font-bangla text-xs leading-relaxed text-[var(--nyt-ink-secondary)]">
                    {lang === 'en'
                      ? 'Scheduled peak-hour bulletins air 10 times daily across Bangladesh Standard Time (08:00–23:45 BST).'
                      : 'বাংলাদেশ সময় সকাল ৮টা থেকে রাত ১১:৪৫ পর্যন্ত প্রতিদিন ১০টি নির্ধারিত পিক-আওয়ার বুলেটিন প্রচারিত হয়।'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {liveStream.isLive && liveStream.embedUrl && onOpenLiveDock && (
                    <button
                      type="button"
                      onClick={() => {
                        onVideoPlay?.();
                        onOpenLiveDock();
                      }}
                      className="font-bangla min-h-[44px] rounded-sm border border-[var(--nyt-border-strong)] bg-[var(--nyt-editorial-blue)] px-4 text-xs font-semibold text-[var(--nyt-accent-ink)] hover:opacity-90"
                    >
                      {lang === 'en' ? 'Pop-out Mini Player' : 'মিনি-প্লেয়ারে দেখুন'}
                    </button>
                  )}
                  <a
                    href={liveStream.channelUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="font-bangla inline-flex min-h-[44px] items-center rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] px-4 text-xs font-medium text-[var(--nyt-ink-primary)] hover:bg-[var(--nyt-surface)]"
                  >
                    {lang === 'en' ? 'YouTube Channel ↗' : 'ইউটিউব চ্যানেল ↗'}
                  </a>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeVideos.length === 0 ? (
          <p className="font-bangla border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-6 text-sm text-[var(--nyt-ink-secondary)]">
            {lang === 'en'
              ? 'No verified channel videos have been published yet.'
              : 'যাচাইকৃত চ্যানেলের কোনো ভিডিও এখনো প্রকাশিত হয়নি।'}
          </p>
        ) : activeVideos.length === 1 ? (
          (() => {
            const vid = activeVideos[0];
            const isLoaded = Boolean(unmaskedVideos[vid.id]);
            const posterSrc =
              !failedThumbs[vid.id] && vid.thumbnailUrl
                ? vid.thumbnailUrl
                : FALLBACK_POSTERS[0];
            return (
              <article className="grid grid-cols-1 overflow-hidden border border-[var(--nyt-border)] bg-[var(--nyt-surface)] lg:grid-cols-12">
                <div className="relative aspect-video w-full bg-[var(--nyt-canvas)] lg:col-span-7 lg:border-r lg:border-[var(--nyt-border)]">
                  {isLoaded ? (
                    failedEmbeds[vid.id] ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#0A0F1A] px-6 text-center text-white">
                        <p className="font-bangla text-xs font-semibold text-slate-200">
                          {lang === 'en'
                            ? 'Embed unavailable — watch directly on YouTube.'
                            : 'এমবেড ভিডিওটি লোড হয়নি — সরাসরি YouTube-এ দেখুন।'}
                        </p>
                        <a
                          href={`https://www.youtube.com/watch?v=${encodeURIComponent(vid.youtubeVideoId)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-bangla inline-flex min-h-[40px] items-center rounded-sm bg-[var(--nyt-signal-red)] px-4 py-2 text-xs font-semibold text-white"
                        >
                          {lang === 'en' ? 'Watch on YouTube ↗' : 'YouTube-এ দেখুন ↗'}
                        </a>
                      </div>
                    ) : (
                      <iframe
                        src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid.youtubeVideoId)}?autoplay=1&rel=0`}
                        title={vid.titleBn}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        onError={() =>
                          setFailedEmbeds((prev) => ({ ...prev, [vid.id]: true }))
                        }
                        className="h-full w-full border-0"
                      />
                    )
                  ) : (
                    <>
                      <SafeNewsImage
                        src={posterSrc}
                        alt={vid.titleBn}
                        width={1280}
                        height={720}
                        onFallback={() =>
                          setFailedThumbs((prev) => ({ ...prev, [vid.id]: true }))
                        }
                        className="nyt-photojournalism h-full w-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onVideoPlay?.();
                          setUnmaskedVideos({ [vid.id]: true });
                        }}
                        className="absolute inset-0 flex items-center justify-center bg-black/35 transition-colors hover:bg-black/50"
                      >
                        <span className="inline-flex min-h-[44px] items-center gap-2 border border-white bg-[#121212]/90 px-4 py-2 text-xs font-semibold text-white">
                          <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                          <span className="font-bangla">
                            {lang === 'en'
                              ? `Watch Video (${vid.durationLabel})`
                              : `ভিডিও দেখুন (${vid.durationLabel})`}
                          </span>
                        </span>
                      </button>
                    </>
                  )}
                </div>
                <div className="flex flex-col justify-between gap-4 p-6 lg:col-span-5">
                  <div className="space-y-3">
                    <div className="font-bangla flex flex-wrap items-center gap-x-2 text-xs text-[var(--nyt-ink-secondary)]">
                      <span className="font-semibold text-[var(--nyt-signal-red-ink)]">
                        {vid.screenLabelBn}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{vid.category}</span>
                    </div>
                    <h3 className="font-editorial text-xl font-bold leading-snug text-[var(--nyt-ink-primary)]">
                      {vid.titleBn}
                    </h3>
                    <p className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
                      {lang === 'en'
                        ? 'Synced directly from the official Banglar Voice YouTube channel. New broadcasts appear here automatically after channel upload.'
                        : 'বাংলার ভয়েসের অফিশিয়াল ইউটিউব চ্যানেল থেকে সরাসরি সিঙ্ককৃত। নতুন বুলেটিন আপলোড হলে স্বয়ংক্রিয়ভাবে এখানে যুক্ত হবে।'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--nyt-border)] pt-4 text-xs text-[var(--nyt-ink-secondary)]">
                    <span className="font-bangla">{vid.publishedAtLabel}</span>
                    <a
                      href={`https://www.youtube.com/watch?v=${encodeURIComponent(vid.youtubeVideoId)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-bangla font-semibold text-[var(--nyt-editorial-blue-ink)] hover:underline"
                    >
                      {lang === 'en' ? 'Open on YouTube ↗' : 'ইউটিউবে দেখুন ↗'}
                    </a>
                  </div>
                </div>
              </article>
            );
          })()
        ) : (
          <div className="space-y-5">
            <div
              className={`grid grid-cols-1 gap-6 ${
                activeVideos.length === 2
                  ? 'md:grid-cols-2'
                  : activeVideos.length === 3
                    ? 'md:grid-cols-3'
                    : 'md:grid-cols-2 lg:grid-cols-4'
              }`}
            >
              {(showAllVideos || isFocusedVideo ? activeVideos : activeVideos.slice(0, 4)).map((vid, idx) => {
                const isLoaded = Boolean(unmaskedVideos[vid.id]);
                const fallbackPoster = FALLBACK_POSTERS[idx % FALLBACK_POSTERS.length];
                const posterSrc =
                  !failedThumbs[vid.id] && vid.thumbnailUrl
                    ? vid.thumbnailUrl
                    : fallbackPoster;
                return (
                  <article
                    key={vid.id}
                    className="flex flex-col justify-between border border-[var(--nyt-border)] bg-[var(--nyt-surface)]"
                  >
                    <div>
                      <figure>
                        <div className="relative aspect-video w-full overflow-hidden border-b border-[var(--nyt-border)] bg-[var(--nyt-canvas)]">
                          {isLoaded ? (
                            failedEmbeds[vid.id] ? (
                              <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#0A0F1A] px-4 text-center text-white">
                                <p className="font-bangla text-[11px] font-medium text-slate-200">
                                  {lang === 'en'
                                    ? 'Video unavailable in embed.'
                                    : 'ভিডিওটি এমবেডে পাওয়া যাচ্ছে না।'}
                                </p>
                                <a
                                  href={`https://www.youtube.com/watch?v=${encodeURIComponent(vid.youtubeVideoId)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-bangla inline-flex min-h-[34px] items-center rounded-sm bg-[var(--nyt-signal-red)] px-3 py-1 text-[11px] font-semibold text-white"
                                >
                                  {lang === 'en' ? 'Watch on YouTube ↗' : 'YouTube-এ দেখুন ↗'}
                                </a>
                              </div>
                            ) : (
                              <iframe
                                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid.youtubeVideoId)}?autoplay=1&rel=0`}
                                title={vid.titleBn}
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                allowFullScreen
                                onError={() =>
                                  setFailedEmbeds((prev) => ({ ...prev, [vid.id]: true }))
                                }
                                className="h-full w-full border-0"
                              />
                            )
                          ) : (
                            <>
                              <SafeNewsImage
                                src={posterSrc}
                                alt={vid.titleBn}
                                width={1280}
                                height={720}
                                onFallback={() =>
                                  setFailedThumbs((prev) => ({ ...prev, [vid.id]: true }))
                                }
                                className="nyt-photojournalism h-full w-full object-cover"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  onVideoPlay?.();
                                  setUnmaskedVideos({ [vid.id]: true });
                                }}
                                className="absolute inset-0 flex items-center justify-center bg-black/35 transition-colors hover:bg-black/50"
                              >
                                <span className="inline-flex min-h-[40px] items-center gap-2 border border-white bg-[#121212]/90 px-3 py-1.5 text-xs font-semibold text-white">
                                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                                  <span className="font-bangla">
                                    {lang === 'en' ? 'Play Video' : 'ভিডিও দেখুন'}
                                  </span>
                                </span>
                                <span className="sr-only"> — {vid.titleBn}</span>
                              </button>
                            </>
                          )}
                        </div>
                        <figcaption className="mt-2 px-4">
                          <span className="font-bangla nyt-credit-line block">{vid.taslCredit}</span>
                        </figcaption>
                      </figure>

                      <div className="space-y-2 p-4">
                        <div className="font-bangla flex flex-wrap items-center gap-x-2 text-xs text-[var(--nyt-ink-secondary)]">
                          <span className="font-semibold text-[var(--nyt-signal-red-ink)]">
                            {vid.screenLabelBn}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{vid.category}</span>
                        </div>
                        <h3 className="font-editorial text-sm font-bold leading-snug text-[var(--nyt-ink-primary)]">
                          {vid.titleBn}
                        </h3>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-[var(--nyt-border)] px-4 py-2 text-xs text-[var(--nyt-ink-secondary)]">
                      <span className="font-bangla truncate">{vid.publishedAtLabel}</span>
                      <a
                        href={`https://www.youtube.com/watch?v=${encodeURIComponent(vid.youtubeVideoId)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bangla shrink-0 font-semibold text-[var(--nyt-editorial-blue-ink)] hover:underline"
                      >
                        {lang === 'en' ? 'YouTube ↗' : 'YouTube-এ দেখুন ↗'}
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
            {!isFocusedVideo && activeVideos.length > 4 && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowAllVideos((v) => !v)}
                  className="font-bangla min-h-[40px] rounded-sm border border-[var(--nyt-border-strong)] bg-[var(--nyt-surface)] px-5 py-2 text-xs font-semibold text-[var(--nyt-ink-primary)] hover:bg-[var(--nyt-well)]"
                >
                  {showAllVideos
                    ? lang === 'en'
                      ? 'Show fewer videos'
                      : 'কম ভিডিও দেখুন'
                    : lang === 'en'
                      ? `Show all ${activeVideos.length} videos`
                      : `সব ভিডিও দেখুন (${new Intl.NumberFormat('bn-BD').format(activeVideos.length)}টি)`}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {/* 3. Daily E-Paper Archive + Capped Reader AI Assistant + Newsletter */}
      {showEpaper && (
      <section
        id="epaper-and-assistant"
        aria-label={
          lang === 'en'
            ? 'Daily e-Paper Archive and News Assistant'
            : 'দৈনিক ই-পেপার আর্কাইভ এবং তথ্য সহায়ক'
        }
        className={
          isFocusedEpaper
            ? 'border-t-2 border-[var(--nyt-border-strong)] pt-5'
            : 'scroll-mt-20 grid grid-cols-1 gap-8 border-t-2 border-[var(--nyt-border-strong)] pt-6 lg:grid-cols-12'
        }
      >
        {/* Daily E-Paper Archive */}
        <div
          className={
            isFocusedEpaper
              ? 'space-y-4'
              : 'space-y-4 lg:col-span-7 lg:border-r lg:border-[var(--nyt-border)] lg:pr-8'
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nyt-border)] pb-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
              <h2 className="font-bangla text-lg font-bold text-[var(--nyt-ink-primary)]">
                {lang === 'en' ? 'Daily e-Paper Archive' : 'দৈনিক ই-পেপার আর্কাইভ'}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {activeEditions.map((ed) => (
                <button
                  key={ed.id}
                  type="button"
                  onClick={() => setSelectedEditionId(ed.id)}
                  aria-pressed={selectedEdition?.id === ed.id}
                  className={`font-mono-code min-h-[36px] rounded-sm border px-3 py-1 text-xs font-medium ${
                    selectedEdition?.id === ed.id
                      ? 'border-[var(--nyt-border-strong)] bg-[var(--nyt-ink-primary)] font-semibold text-[var(--nyt-canvas)]'
                      : 'border-[var(--nyt-border)] bg-[var(--nyt-well)] text-[var(--nyt-ink-secondary)]'
                  }`}
                >
                  {ed.editionDate}
                </button>
              ))}
            </div>
          </div>

          {!selectedEdition ? (
            <p className="font-bangla border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-6 text-sm text-[var(--nyt-ink-secondary)]">
              দৈনিক ই-পেপারের কোনো যাচাইকৃত সংস্করণ এখনো প্রকাশিত হয়নি। অটোপাইলট পাইপলাইন থেকে সংবাদ প্রকাশ হলে এখানে স্বয়ংক্রিয়ভাবে যুক্ত হবে।
            </p>
          ) : null}

          {selectedEdition && (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-12">
              <figure className="sm:col-span-5">
                {selectedEdition.coverImageUrl ? (
                  <div className="aspect-[3/2] w-full overflow-hidden border border-[var(--nyt-border)] bg-[var(--nyt-canvas)]">
                    <SafeNewsImage
                      src={selectedEdition.coverImageUrl}
                      alt={selectedEdition.editionLabelBn}
                      width={1200}
                      height={800}
                      className="nyt-photojournalism h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="flex aspect-[3/2] w-full flex-col justify-between border-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] p-5">
                    <span className="font-bangla text-[11px] font-bold tracking-wide text-[var(--nyt-signal-red-ink)]">
                      {lang === 'en' ? 'DIGITAL BROADSHEET' : 'ডিজিটাল ব্রডশিট সংস্করণ'}
                    </span>
                    <p className="font-editorial text-lg font-bold leading-snug text-[var(--nyt-ink-primary)]">
                      বাংলার ভয়েস · দৈনিক ই-পেপার
                    </p>
                    <p className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
                      {selectedEdition.editionLabelBn}
                    </p>
                  </div>
                )}
                <figcaption className="mt-2">
                  <span className="font-bangla nyt-credit-line block">
                    {selectedEdition.taslCredit}
                  </span>
                </figcaption>
              </figure>

              <div className="space-y-3 sm:col-span-7">
                <p className="font-bangla text-xs font-semibold text-[var(--nyt-editorial-blue-ink)]">
                  {selectedEdition.editionLabelBn} · {selectedEdition.pageCount} পৃষ্ঠা
                </p>
                <h3 className="font-editorial text-xl font-bold text-[var(--nyt-ink-primary)]">
                  {selectedEdition.leadHeadlineBn}
                </h3>
                <p className="font-bangla editorial-prose text-sm text-[var(--nyt-ink-primary)]">
                  {selectedEdition.leadSummaryBn}
                </p>

                <div className="space-y-2 border-t border-[var(--nyt-border)] pt-3">
                  {selectedEdition.sections.map((sec) => (
                    <div key={sec.pageNumber} className="nyt-rule-dotted pb-2 last:border-b-0">
                      <p className="font-bangla text-xs font-semibold text-[var(--nyt-ink-primary)]">
                        পৃষ্ঠা {sec.pageNumber} · {sec.sectionBn}: {sec.headlineBn}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <button
                    type="button"
                    data-testid="open-epaper-viewer"
                    onClick={() => {
                      setEpaperPageIdx(0);
                      setEpaperZoom(100);
                      setEpaperModalOpen(true);
                    }}
                    className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm bg-[var(--nyt-editorial-blue)] px-4 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] hover:opacity-90"
                  >
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>ব্রডশিট ই-পেপার পাতা পড়ুন (জুম)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="font-bangla inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-3 py-2 text-xs font-semibold text-[var(--nyt-ink-primary)] hover:border-[var(--nyt-border-strong)]"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>প্রিন্ট সংস্করণ</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right (5 cols): Capped AI Assistant & Daily Newsletter */}
        {showSidebarWidgets && (
        <div className="space-y-6 lg:col-span-5">
          {/* Capped Verified News Assistant */}
          <div
            data-testid="public-ai-assistant"
            className="space-y-3 border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-4"
          >
            <div className="flex items-center justify-between border-b border-[var(--nyt-border)] pb-2">
              <div className="flex items-center gap-2">
                <MessageSquare
                  className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]"
                  aria-hidden="true"
                />
                <h2 className="font-bangla text-sm font-bold text-[var(--nyt-ink-primary)]">
                  {lang === 'en'
                    ? 'Verified News Assistant'
                    : 'সংবাদ তথ্য সহায়ক (যাচাইকৃত সূত্রভিত্তিক)'}
                </h2>
              </div>
              <span className="font-mono-code text-[11px] text-[var(--nyt-ink-secondary)]">
                {aiAnswer ? `${aiAnswer.remaining}/5 left` : 'Cap: 5/15m'}
              </span>
            </div>

            <form onSubmit={handleAskAssistant} className="flex gap-2">
              <label htmlFor="public-ai-question" className="sr-only">
                {lang === 'en' ? 'Ask about published news' : 'সংবাদ সম্পর্কে প্রশ্ন করুন'}
              </label>
              <input
                id="public-ai-question"
                type="text"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                placeholder={
                  lang === 'en'
                    ? 'Ask briefly about published reports...'
                    : 'প্রকাশিত সংবাদ সম্পর্কে সংক্ষেপে জিজ্ঞাসা করুন...'
                }
                className="font-bangla min-h-[40px] flex-1 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-2 text-xs text-[var(--nyt-ink-primary)]"
              />
              <button
                type="submit"
                disabled={aiLoading}
                className="font-bangla inline-flex min-h-[40px] items-center gap-1.5 rounded-sm bg-[var(--nyt-editorial-blue)] px-3 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{aiLoading ? (lang === 'en' ? 'Searching...' : 'খুঁজছি...') : lang === 'en' ? 'Ask' : 'জিজ্ঞাসা'}</span>
              </button>
            </form>

            {aiError && (
              <p
                role="alert"
                className="font-bangla text-xs font-semibold text-[var(--nyt-signal-red-ink)]"
              >
                {aiError}
              </p>
            )}

            {aiAnswer && (
              <div className="space-y-2 border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] p-3">
                <p className="font-bangla editorial-prose text-xs text-[var(--nyt-ink-primary)]">
                  {aiAnswer.answerBn}
                </p>
                {aiAnswer.citations.length > 0 && (
                  <p className="font-bangla text-[11px] text-[var(--nyt-ink-secondary)]">
                    {lang === 'en' ? 'Sources:' : 'সূত্র:'} {aiAnswer.citations.map((c) => c.sourceName).join(', ')}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Newsletter Subscription */}
          <div className="space-y-3 border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-4">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
              <h2 className="font-bangla text-sm font-bold text-[var(--nyt-ink-primary)]">
                {lang === 'en' ? 'Daily Briefing Newsletter' : 'প্রাত্যহিক সংবাদ সংকলন নিবন্ধন'}
              </h2>
            </div>
            <p className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
              {lang === 'en'
                ? 'Receive our verified morning briefing straight to your inbox.'
                : 'প্রতিদিন সকালের যাচাইকৃত শীর্ষ সংবাদের সারাংশ আপনার ইমেইলে পান।'}
            </p>
            <form onSubmit={handleSubscribe} className="flex gap-2">
              <label htmlFor="newsletter-email" className="sr-only">
                {lang === 'en' ? 'Email address' : 'ইমেইল ঠিকানা'}
              </label>
              <input
                id="newsletter-email"
                type="email"
                required
                value={newsletterEmail}
                onChange={(e) => setNewsletterEmail(e.target.value)}
                placeholder="reader@example.com"
                className="min-h-[40px] flex-1 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-2 text-xs text-[var(--nyt-ink-primary)]"
              />
              <button
                type="submit"
                disabled={newsletterLoading}
                className="font-bangla min-h-[40px] rounded-sm border border-[var(--nyt-border-strong)] bg-[var(--nyt-ink-primary)] px-4 py-2 text-xs font-semibold text-[var(--nyt-canvas)]"
              >
                {newsletterLoading ? '...' : lang === 'en' ? 'Subscribe' : 'নিবন্ধন'}
              </button>
            </form>
            {newsletterStatus && (
              <p
                role="status"
                className={`font-bangla text-xs font-semibold ${
                  newsletterStatus.ok
                    ? 'text-[var(--nyt-editorial-blue-ink)]'
                    : 'text-[var(--nyt-signal-red-ink)]'
                }`}
              >
                {newsletterStatus.message}
              </p>
            )}
          </div>
        </div>
        )}
      </section>
      )}

      {/* Interactive Zoomable Multi-Page Broadsheet E-Paper Reader Modal */}
      {epaperModalOpen && selectedEdition && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`ই-পেপার সংস্করণ: ${selectedEdition.editionLabelBn}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-6"
          onClick={() => setEpaperModalOpen(false)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-5xl flex-col border-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nyt-border)] bg-[var(--nyt-well)] px-4 py-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedEdition.sections.map((sec, idx) => (
                  <button
                    key={sec.pageNumber}
                    type="button"
                    onClick={() => setEpaperPageIdx(idx)}
                    aria-pressed={epaperPageIdx === idx}
                    className={`font-bangla min-h-[36px] rounded-sm border px-3 py-1 text-xs font-semibold ${
                      epaperPageIdx === idx
                        ? 'border-[var(--nyt-border-strong)] bg-[var(--nyt-ink-primary)] text-[var(--nyt-canvas)]'
                        : 'border-[var(--nyt-border)] bg-[var(--nyt-canvas)] text-[var(--nyt-ink-primary)]'
                    }`}
                  >
                    পৃষ্ঠা {sec.pageNumber} · {sec.sectionBn}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setEpaperZoom((z) =>
                      z === 200 ? 150 : z === 150 ? 125 : z === 125 ? 100 : 100,
                    )
                  }
                  aria-label="জুম কমান"
                  className="inline-flex h-9 w-9 items-center justify-center border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] text-[var(--nyt-ink-primary)]"
                >
                  <ZoomOut className="h-4 w-4" aria-hidden="true" />
                </button>
                <span className="font-mono-code min-w-[52px] text-center text-xs font-semibold text-[var(--nyt-ink-primary)]">
                  {epaperZoom}%
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setEpaperZoom((z) =>
                      z === 100 ? 125 : z === 125 ? 150 : z === 150 ? 200 : 200,
                    )
                  }
                  aria-label="জুম বাড়ান"
                  className="inline-flex h-9 w-9 items-center justify-center border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] text-[var(--nyt-ink-primary)]"
                >
                  <ZoomIn className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="font-bangla inline-flex min-h-[36px] items-center gap-1.5 border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-1 text-xs font-semibold text-[var(--nyt-ink-primary)]"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>প্রিন্ট</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEpaperModalOpen(false)}
                  aria-label="ই-পেপার বন্ধ করুন"
                  className="inline-flex h-9 w-9 items-center justify-center border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] text-[var(--nyt-ink-primary)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Broadsheet Paper Canvas */}
            <div className="flex-1 overflow-auto bg-[var(--nyt-well)] p-4 sm:p-6">
              <div
                className={`mx-auto border-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)] p-6 transition-[width] duration-150 sm:p-8 ${
                  epaperZoom === 200
                    ? 'w-[200%] max-w-none'
                    : epaperZoom === 150
                      ? 'w-[150%] max-w-none'
                      : epaperZoom === 125
                        ? 'w-[125%] max-w-none'
                        : 'w-full max-w-4xl'
                }`}
              >
                <div className="border-b-4 border-double border-[var(--nyt-border-strong)] pb-4 text-center">
                  <p className="font-editorial text-3xl font-bold text-[var(--nyt-ink-primary)]">
                    বাংলার ভয়েস · দৈনিক ব্রডশিট ই-পেপার
                  </p>
                  <p className="font-bangla mt-1 text-xs font-semibold text-[var(--nyt-ink-secondary)]">
                    {selectedEdition.editionLabelBn} · পৃষ্ঠা{' '}
                    {selectedEdition.sections[epaperPageIdx]?.pageNumber ?? 1} /{' '}
                    {selectedEdition.pageCount}
                  </p>
                </div>

                {(() => {
                  const activeSec =
                    selectedEdition.sections[epaperPageIdx] ?? selectedEdition.sections[0];
                  return (
                    <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-12">
                      <div className="space-y-4 md:col-span-7 md:border-r md:border-[var(--nyt-border)] md:pr-6">
                        <span className="font-bangla text-xs font-bold text-[var(--nyt-signal-red-ink)]">
                          {activeSec?.sectionBn ?? 'প্রথম পাতা'}
                        </span>
                        <h3 className="font-editorial text-2xl font-bold leading-snug text-[var(--nyt-ink-primary)]">
                          {activeSec?.headlineBn ?? selectedEdition.leadHeadlineBn}
                        </h3>
                        <p className="font-bangla editorial-prose text-sm leading-relaxed text-[var(--nyt-ink-primary)]">
                          {activeSec?.summaryBn ?? selectedEdition.leadSummaryBn}
                        </p>
                        {selectedEdition.coverImageUrl ? (
                          <figure className="border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-2">
                            <SafeNewsImage
                              src={selectedEdition.coverImageUrl}
                              alt={selectedEdition.editionLabelBn}
                              width={1200}
                              height={800}
                              className="nyt-photojournalism aspect-video w-full object-cover"
                            />
                            <figcaption className="mt-2">
                              <span className="font-bangla nyt-credit-line block">
                                {selectedEdition.taslCredit}
                              </span>
                            </figcaption>
                          </figure>
                        ) : (
                          <div className="border-y-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-well)] p-4">
                            <p className="font-bangla text-xs font-semibold text-[var(--nyt-ink-secondary)]">
                              {lang === 'en'
                                ? 'Verified photo pending from newsroom archive — no unrelated stock photo shown.'
                                : 'যাচাইকৃত মূল আলোকচিত্র সংযুক্ত হয়নি — অপ্রাসঙ্গিক ছবি প্রদর্শন করা হয়নি।'}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="space-y-4 md:col-span-5">
                        <p className="font-bangla border-b border-[var(--nyt-border)] pb-2 text-xs font-bold text-[var(--nyt-ink-primary)]">
                          সম্পাদকীয় সংকলন সূচি
                        </p>
                        {activeArticles.slice(0, 4).map((art) => (
                          <div key={art.id} className="nyt-rule-dotted space-y-1 pb-3">
                            <span className="font-bangla text-[11px] font-semibold text-[var(--nyt-editorial-blue-ink)]">
                              {art.category}
                            </span>
                            <p className="font-editorial text-sm font-bold text-[var(--nyt-ink-primary)]">
                              {art.headline}
                            </p>
                            <p className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
                              {art.deck.slice(0, 120)}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
