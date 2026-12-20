import { useEffect, useMemo, useState } from 'react';
import {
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
import { ARTICLES, type NewsArticle } from '../data/newsroomData';

interface PublicPortalExtrasProps {
  articles: NewsArticle[];
  videos: YouTubeVideoRecord[];
  epaperEditions: EpaperEditionRecord[];
  onPlayArticle: (article: NewsArticle) => void;
}

const FALLBACK_POSTERS = [
  dhakaSkylineImg,
  chittagongPortImg,
  aiLabImg,
  globalSummitImg,
];

const DEFAULT_VIDEOS: YouTubeVideoRecord[] = [
  {
    id: 'yt_hub_01',
    youtubeVideoId: 'M7lc1UVf-VE',
    titleBn: 'ঢাকা মেট্রো ও বাণিজ্যিক করিডোর: অর্থনৈতিক প্রভাব বিশ্লেষণ',
    category: 'অর্থনীতি',
    durationLabel: '০২:১৫',
    screenLabelBn: 'প্রতীকী ছবি',
    taslCredit: 'Dhaka Corridor Brief | BVAI Broadcast | YouTube Archive | CC-BY-4.0',
    publishedAtLabel: 'সন্ধ্যা ৭:৩০ BDT',
    sortOrder: 1,
    isFeatured: true,
    createdAtUtc: '2026-12-17T00:00:00.000Z',
  },
  {
    id: 'yt_hub_02',
    youtubeVideoId: 'aqz-KE-bpKQ',
    titleBn: 'চট্টগ্রাম বন্দরে অটোমেটেড টার্মিনাল ও রপ্তানি গতি প্রতিবেদন',
    category: 'বাণিজ্য',
    durationLabel: '০১:৪৫',
    screenLabelBn: 'আর্কাইভ ফুটেজ',
    taslCredit: 'Chittagong Port Report | BVAI Bureau | YouTube Archive | CC-BY-4.0',
    publishedAtLabel: 'বিকেল ৪:০০ BDT',
    sortOrder: 2,
    isFeatured: true,
    createdAtUtc: '2026-12-17T00:00:00.000Z',
  },
  {
    id: 'yt_hub_03',
    youtubeVideoId: 'YE7VzlLtp-4',
    titleBn: 'লো-ল্যাটেন্সি বাংলা এজ এআই ও ভয়েস যাচাইকরণ প্রক্রিয়া',
    category: 'প্রযুক্তি',
    durationLabel: '০২:০২',
    screenLabelBn: 'প্রতীকী ছবি',
    taslCredit: 'Bangla Edge AI | BVAI Tech Desk | YouTube Archive | CC-BY-4.0',
    publishedAtLabel: 'দুপুর ২:০০ BDT',
    sortOrder: 3,
    isFeatured: true,
    createdAtUtc: '2026-12-17T00:00:00.000Z',
  },
  {
    id: 'yt_hub_04',
    youtubeVideoId: 'LXb3EKWsInQ',
    titleBn: 'জেনেভা ডিজিটাল কাস্টমস ও দক্ষিণ এশীয় সরবরাহ করিডোর',
    category: 'বিশ্ব',
    durationLabel: '০১:৫২',
    screenLabelBn: 'আর্কাইভ ফুটেজ',
    taslCredit: 'Geneva Trade Dispatch | BVAI Global | YouTube Archive | CC-BY-4.0',
    publishedAtLabel: 'সকাল ১০:০০ BDT',
    sortOrder: 4,
    isFeatured: true,
    createdAtUtc: '2026-12-17T00:00:00.000Z',
  },
];

const DEFAULT_EPAPER: EpaperEditionRecord[] = [
  {
    id: 'epaper_2026_12_17',
    editionDate: '2026-12-17',
    editionLabelBn: 'বৃহস্পতিবার, ১৭ ডিসেম্বর ২০২৬ · ঢাকা সংস্করণ',
    leadHeadlineBn: 'বাণিজ্য করিডোর ও ডিজিটাল বন্দরে নতুন বিনিয়োগ কাঠামো',
    leadSummaryBn:
      'প্রথম পাতায় ঢাকার মেট্রো করিডোর সমীক্ষা, চট্টগ্রাম বন্দরের রেকর্ড ও জেনেভা ডিজিটাল শুল্ক চুক্তির পূর্ণাঙ্গ বিশ্লেষণ।',
    pageCount: 8,
    sections: [
      {
        pageNumber: 1,
        sectionBn: 'প্রথম পাতা',
        headlineBn: 'ঢাকার মেট্রো করিডোরে নতুন বাণিজ্যিক বিনিয়োগ, পরিবহন ব্যয় কমবে ১৮ শতাংশ',
        summaryBn: 'দ্রুতগতির গণপরিবহন ও ফিডার রুট সমন্বয়ে নগর সরবরাহ ব্যবস্থায় উল্লেখযোগ্য গতি।',
      },
      {
        pageNumber: 2,
        sectionBn: 'জাতীয় ও বন্দর',
        headlineBn: 'চট্টগ্রাম বন্দরে অটোমেটেড কনটেইনার হ্যান্ডলিংয়ে নতুন দৈনিক রেকর্ড',
        summaryBn: 'নিউমুরিং টার্মিনালে জাহাজের গড় অবস্থানকাল ২৪ ঘণ্টার নিচে নেমে এসেছে।',
      },
    ],
    coverImageUrl: dhakaSkylineImg,
    taslCredit: 'Dhaka Morning Broadsheet | BVAI Print Desk | Wikimedia Commons | CC-BY-4.0',
    createdAtUtc: '2026-12-17T00:00:00.000Z',
  },
];

export function PublicPortalExtras({
  articles,
  videos,
  epaperEditions,
  onPlayArticle,
}: PublicPortalExtrasProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [unmaskedVideos, setUnmaskedVideos] = useState<Record<string, boolean>>({});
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

  const activeArticles = articles.length > 0 ? articles : ARTICLES;
  const activeVideos = (videos.length > 0 ? videos : DEFAULT_VIDEOS).slice(0, 4);
  const activeEditions = epaperEditions.length > 0 ? epaperEditions : DEFAULT_EPAPER;
  const selectedEdition =
    activeEditions.find((e) => e.id === selectedEditionId) ?? activeEditions[0];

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
      const res = await fetch('/api/public/newsletter', {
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
      const res = await fetch('/api/public/assistant', {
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

  return (
    <div data-surface="reader" className="mt-12 space-y-12">
      {/* 1. Unified Archive Search */}
      <section
        id="unified-archive-search"
        aria-label="ইউনিফাইড আর্কাইভ অনুসন্ধান"
        className="space-y-4 border-t-2 border-[var(--nyt-border-strong)] pt-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-bangla text-lg font-bold text-[var(--nyt-ink-primary)]">
              সংবাদ, ভিডিও ও ই-পেপার আর্কাইভ অনুসন্ধান
            </h2>
            <p className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
              যাচাইকৃত প্রতিবেদন, ইউটিউব বুলেটিন এবং দৈনিক মুদ্রিত সংস্করণ একসঙ্গে খুঁজুন
            </p>
          </div>
          <form
            onSubmit={(e) => e.preventDefault()}
            className="flex w-full max-w-md items-center gap-2"
          >
            <label htmlFor="public-archive-search" className="sr-only">
              আর্কাইভ অনুসন্ধান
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
                placeholder="শিরোনাম, বিভাগ বা বিষয় লিখুন..."
                className="font-bangla min-h-[40px] w-full rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] pr-3 pl-9 text-xs text-[var(--nyt-ink-primary)] placeholder:text-[var(--nyt-ink-secondary)]"
              />
            </div>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="font-bangla min-h-[40px] rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] px-3 py-2 text-xs font-medium text-[var(--nyt-ink-primary)]"
              >
                মুছুন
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

      {/* 2. Masked 4-Video YouTube Hub */}
      <section
        id="youtube-video-hub"
        data-testid="public-youtube-hub"
        aria-label="মাস্কড ইউটিউব ভিডিও হাব"
        className="space-y-6 border-t-2 border-[var(--nyt-border-strong)] pt-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--nyt-border)] pb-3">
          <h2 className="font-bangla text-lg font-bold text-[var(--nyt-ink-primary)]">
            ভিডিও প্রতিবেদন · ইউটিউব হাব (৪টি যাচাইকৃত বুলেটিন)
          </h2>
          <span className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
            বাধ্যতামূলক পর্দার লেবেল ও টিএএসএল স্বীকৃতিযুক্ত
          </span>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {activeVideos.map((vid, idx) => {
            const isLoaded = Boolean(unmaskedVideos[vid.id]);
            const posterSrc = FALLBACK_POSTERS[idx % FALLBACK_POSTERS.length];
            return (
              <article
                key={vid.id}
                className="flex flex-col justify-between border border-[var(--nyt-border)] bg-[var(--nyt-surface)]"
              >
                <div>
                  <figure>
                    <div className="relative aspect-video w-full overflow-hidden border-b border-[var(--nyt-border)] bg-[var(--nyt-canvas)]">
                      {isLoaded ? (
                        <iframe
                          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid.youtubeVideoId)}?autoplay=1&rel=0`}
                          title={vid.titleBn}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                          className="h-full w-full border-0"
                        />
                      ) : (
                        <>
                          <img
                            src={posterSrc}
                            alt={vid.titleBn}
                            width={1280}
                            height={720}
                            className="nyt-photojournalism h-full w-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setUnmaskedVideos((prev) => ({ ...prev, [vid.id]: true }))
                            }
                            className="absolute inset-0 flex items-center justify-center bg-black/35 transition-colors hover:bg-black/50"
                          >
                            <span className="inline-flex min-h-[40px] items-center gap-2 border border-white bg-[#121212]/90 px-3 py-1.5 text-xs font-semibold text-white">
                              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                              <span className="font-bangla">ভিডিও দেখুন ({vid.durationLabel})</span>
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

                <div className="border-t border-[var(--nyt-border)] px-4 py-2 text-xs text-[var(--nyt-ink-secondary)]">
                  <span className="font-bangla">{vid.publishedAtLabel}</span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* 3. Daily E-Paper Archive + Capped Reader AI Assistant + Newsletter */}
      <section
        id="epaper-and-assistant"
        aria-label="দৈনিক ই-পেপার আর্কাইভ এবং তথ্য সহায়ক"
        className="grid grid-cols-1 gap-8 border-t-2 border-[var(--nyt-border-strong)] pt-6 lg:grid-cols-12"
      >
        {/* Left (7 cols): Daily E-Paper Archive */}
        <div className="space-y-4 lg:col-span-7 lg:border-r lg:border-[var(--nyt-border)] lg:pr-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nyt-border)] pb-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
              <h2 className="font-bangla text-lg font-bold text-[var(--nyt-ink-primary)]">
                দৈনিক ই-পেপার আর্কাইভ
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {activeEditions.map((ed) => (
                <button
                  key={ed.id}
                  type="button"
                  onClick={() => setSelectedEditionId(ed.id)}
                  aria-pressed={selectedEdition.id === ed.id}
                  className={`font-mono-code min-h-[36px] rounded-sm border px-3 py-1 text-xs font-medium ${
                    selectedEdition.id === ed.id
                      ? 'border-[var(--nyt-border-strong)] bg-[var(--nyt-ink-primary)] font-semibold text-[var(--nyt-canvas)]'
                      : 'border-[var(--nyt-border)] bg-[var(--nyt-well)] text-[var(--nyt-ink-secondary)]'
                  }`}
                >
                  {ed.editionDate}
                </button>
              ))}
            </div>
          </div>

          {selectedEdition && (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-12">
              <figure className="sm:col-span-5">
                <div className="aspect-[3/2] w-full overflow-hidden border border-[var(--nyt-border)] bg-[var(--nyt-canvas)]">
                  <img
                    src={selectedEdition.coverImageUrl || dhakaSkylineImg}
                    alt={selectedEdition.editionLabelBn}
                    width={1200}
                    height={800}
                    className="nyt-photojournalism h-full w-full object-cover"
                  />
                </div>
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
                  সংবাদ তথ্য সহায়ক (যাচাইকৃত সূত্রভিত্তিক)
                </h2>
              </div>
              <span className="font-mono-code text-[11px] text-[var(--nyt-ink-secondary)]">
                {aiAnswer ? `${aiAnswer.remaining}/5 left` : 'Cap: 5/15m'}
              </span>
            </div>

            <form onSubmit={handleAskAssistant} className="flex gap-2">
              <label htmlFor="public-ai-question" className="sr-only">
                সংবাদ সম্পর্কে প্রশ্ন করুন
              </label>
              <input
                id="public-ai-question"
                type="text"
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                placeholder="প্রকাশিত সংবাদ সম্পর্কে সংক্ষেপে জিজ্ঞাসা করুন..."
                className="font-bangla min-h-[40px] flex-1 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-canvas)] px-3 py-2 text-xs text-[var(--nyt-ink-primary)]"
              />
              <button
                type="submit"
                disabled={aiLoading}
                className="font-bangla inline-flex min-h-[40px] items-center gap-1.5 rounded-sm bg-[var(--nyt-editorial-blue)] px-3 py-2 text-xs font-semibold text-[var(--nyt-accent-ink)] disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{aiLoading ? 'খুঁজছি...' : 'জিজ্ঞাসা'}</span>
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
                    সূত্র: {aiAnswer.citations.map((c) => c.sourceName).join(', ')}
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
                প্রাত্যহিক সংবাদ সংকলন নিবন্ধন
              </h2>
            </div>
            <p className="font-bangla text-xs text-[var(--nyt-ink-secondary)]">
              প্রতিদিন সকালের যাচাইকৃত শীর্ষ সংবাদের সারাংশ আপনার ইমেইলে পান।
            </p>
            <form onSubmit={handleSubscribe} className="flex gap-2">
              <label htmlFor="newsletter-email" className="sr-only">
                ইমেইল ঠিকানা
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
                {newsletterLoading ? '...' : 'নিবন্ধন'}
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
      </section>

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
                        <figure className="border border-[var(--nyt-border)] bg-[var(--nyt-surface)] p-2">
                          <img
                            src={selectedEdition.coverImageUrl || dhakaSkylineImg}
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
