import { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  SkipForward,
  Volume2,
  X,
} from 'lucide-react';
import type { NewsArticle } from '../data/newsroomData';
import type { LiveStreamInfo } from './PublicPortalExtras';

interface AudioMiniPlayerProps {
  article: NewsArticle | null;
  isPlaying: boolean;
  liveStream?: LiveStreamInfo | null;
  isLiveDockOpen?: boolean;
  lang?: 'bn' | 'en';
  onTogglePlay: () => void;
  onNext: () => void;
  onClose: () => void;
  onOpenLiveDock?: () => void;
  onCloseLiveDock?: () => void;
}

function formatBanglaTime(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  const raw = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const bnDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return raw.replace(/\d/g, (d) => bnDigits[Number(d)]);
}

function playBroadcastChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = [523.25, 659.25, 783.99];
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.001, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.04, now + idx * 0.08 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.3);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 650);
  } catch {
    // AudioContext blocked or unsupported
  }
}

export function AudioMiniPlayer({
  article,
  isPlaying,
  liveStream,
  isLiveDockOpen = false,
  lang = 'bn',
  onTogglePlay,
  onNext,
  onClose,
  onOpenLiveDock,
  onCloseLiveDock,
}: AudioMiniPlayerProps) {
  const [elapsed, setElapsed] = useState(0);
  const [durationSec, setDurationSec] = useState<number>(60);
  const [speed, setSpeed] = useState<1 | 1.25 | 1.5>(1);
  const [voiceActive, setVoiceActive] = useState(false);
  const [audioStatus, setAudioStatus] = useState<'idle' | 'loading' | 'playing' | 'fallback' | 'error'>('idle');
  const [streamFailedFor, setStreamFailedFor] = useState<string | null>(null);
  const prevArticleId = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const apiBase = (
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL
      ? String((import.meta as any).env.VITE_API_BASE_URL)
      : 'https://banglar-voice-api.onrender.com'
  ).replace(/\/+$/, '');

  const streamKey = article ? `${article.id}:${lang}` : null;
  const resolvedAudioUrl = article
    ? article.audioUrl ||
      (streamFailedFor !== streamKey && article.slug
        ? `${apiBase}/api/public/articles/${encodeURIComponent(article.slug)}/audio?lang=${lang}`
        : null)
    : null;

  useEffect(() => {
    if (!article) return;
    if (prevArticleId.current !== article.id) {
      prevArticleId.current = article.id;
      setElapsed(0);
      setDurationSec(Math.max(1, article.audioDurationSec || 60));
      setStreamFailedFor(null);
      setAudioStatus(isPlaying ? 'loading' : 'idle');
      if (isPlaying) {
        playBroadcastChime();
      }
    }
  }, [article, isPlaying]);

  useEffect(() => {
    if (!article) return;

    if (resolvedAudioUrl) {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      const el = audioRef.current;
      if (el) {
        el.playbackRate = speed;
        if (isPlaying) {
          setAudioStatus('loading');
          el.play()
            .then(() => {
              setVoiceActive(true);
              setAudioStatus('playing');
            })
            .catch(() => {
              setVoiceActive(false);
              setAudioStatus('error');
            });
        } else {
          el.pause();
          setVoiceActive(false);
          setAudioStatus('idle');
        }
      }
      return;
    }

    // Fallback: device speechSynthesis ONLY if a matching bn/en voice actually exists
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      if (isPlaying) {
        const voices = window.speechSynthesis.getVoices();
        const targetPrefix = lang === 'en' ? 'en' : 'bn';
        const matchedVoice = voices.find((v) => v.lang.toLowerCase().startsWith(targetPrefix));
        if (!matchedVoice) {
          setVoiceActive(false);
          setAudioStatus('error');
          return;
        }
        const spokenText =
          lang === 'en' && article.headlineEn
            ? `${article.headlineEn}. ${article.deckEn || ''}`
            : article.anchorScriptBn || `${article.headline}। ${article.deck}`;
        const utterance = new SpeechSynthesisUtterance(spokenText);
        utterance.voice = matchedVoice;
        utterance.lang = matchedVoice.lang;
        utterance.rate = speed;
        utterance.onstart = () => {
          setVoiceActive(true);
          setAudioStatus('fallback');
        };
        utterance.onend = () => {
          setVoiceActive(false);
          setAudioStatus('idle');
        };
        utterance.onerror = () => {
          setVoiceActive(false);
          setAudioStatus('error');
        };
        try {
          window.speechSynthesis.speak(utterance);
        } catch {
          setVoiceActive(false);
          setAudioStatus('error');
        }
      } else {
        setVoiceActive(false);
        setAudioStatus('idle');
      }
    } else if (isPlaying) {
      setAudioStatus('error');
    }

    return () => {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [article, isPlaying, speed, resolvedAudioUrl, lang]);

  useEffect(() => {
    if (!article || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: article.headline,
        artist: 'বাংলার ভয়েস · AI নিউজ অ্যাংকর',
        album: article.category,
      });
    } catch {
      // Ignore environments without MediaMetadata constructor
    }
  }, [article]);

  if (!article && !isLiveDockOpen) return null;

  if (isLiveDockOpen && !article && liveStream?.isLive && liveStream.embedUrl) {
    return (
      <aside
        aria-label={lang === 'en' ? 'Live TV Mini Player' : 'লাইভ টিভি মিনি-প্লেয়ার'}
        className="fixed right-0 bottom-0 left-0 z-50 border-t-2 border-[var(--nyt-border-strong)] bg-[#0A0F1A] text-white sm:right-5 sm:bottom-5 sm:left-auto sm:w-[340px] sm:rounded-sm sm:border"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Radio className="h-4 w-4 shrink-0 text-[#D9232E]" aria-hidden="true" />
            <span className="font-bangla truncate text-xs font-bold">
              {liveStream.isLive
                ? lang === 'en'
                  ? 'LIVE TV · Banglar Voice'
                  : 'লাইভ টিভি · বাংলার ভয়েস'
                : lang === 'en'
                  ? 'LIVE TV Stream'
                  : 'লাইভ টিভি স্ট্রিম'}
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseLiveDock}
            aria-label={lang === 'en' ? 'Close Live TV player' : 'লাইভ টিভি প্লেয়ার বন্ধ করুন'}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-sm text-white hover:bg-white/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="relative aspect-video w-full bg-black">
          <iframe
            src={`${liveStream.embedUrl}${liveStream.embedUrl.includes('?') ? '&' : '?'}autoplay=1`}
            title={liveStream.title || 'Banglar Voice Live TV'}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            className="h-full w-full border-0"
          />
        </div>
      </aside>
    );
  }

  if (!article) return null;

  const progressPct = Math.min(
    100,
    Math.round((elapsed / Math.max(1, durationSec)) * 100),
  );

  const cycleSpeed = () => {
    setSpeed((prev) => (prev === 1 ? 1.25 : prev === 1.25 ? 1.5 : 1));
  };

  const displayHeadline =
    lang === 'en' && article.headlineEn ? article.headlineEn : article.headline;

  return (
    <aside
      aria-label={lang === 'en' ? 'Broadcast Audio Player' : 'এআই সংবাদ অডিও প্লেয়ার'}
      className="fixed inset-x-0 bottom-0 z-50 border-t-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)]"
    >
      {resolvedAudioUrl && (
        <audio
          ref={audioRef}
          src={resolvedAudioUrl}
          preload="none"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDurationSec(d);
          }}
          onPlaying={() => {
            setVoiceActive(true);
            setAudioStatus('playing');
          }}
          onWaiting={() => setAudioStatus('loading')}
          onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
          onError={() => {
            if (!article.audioUrl && streamKey) {
              setStreamFailedFor(streamKey);
            } else {
              setVoiceActive(false);
              setAudioStatus('error');
            }
          }}
          onEnded={onNext}
        />
      )}

      <div className="h-[2px] w-full bg-[var(--nyt-border)]">
        <div
          className="h-full bg-[var(--nyt-editorial-blue)] transition-[width] duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-4 px-4 sm:h-16 sm:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] text-[var(--nyt-editorial-blue-ink)]">
            <Volume2 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="font-bangla truncate text-sm font-semibold text-[var(--nyt-ink-primary)]">
              {displayHeadline}
            </p>
            <p className="font-bangla truncate text-xs text-[var(--nyt-ink-secondary)]">
              <span>{lang === 'en' ? 'Banglar Voice Audio Bulletin' : 'বাংলার ভয়েস অডিও বুলেটিন'}</span>
              <span className="mx-2" aria-hidden="true">·</span>
              <span className="font-mono-code tabular-nums">
                {formatBanglaTime(elapsed)} / {formatBanglaTime(durationSec)}
              </span>
              {audioStatus === 'loading' && (
                <>
                  <span className="mx-2" aria-hidden="true">·</span>
                  <span>{lang === 'en' ? 'Loading audio…' : 'অডিও লোড হচ্ছে…'}</span>
                </>
              )}
              {(audioStatus === 'playing' || audioStatus === 'fallback' || voiceActive) && (
                <>
                  <span className="mx-2" aria-hidden="true">·</span>
                  <span className="font-semibold text-[var(--nyt-signal-red-ink)]">
                    {lang === 'en' ? 'On Air' : 'অডিও চালু'}
                  </span>
                </>
              )}
              {audioStatus === 'error' && (
                <>
                  <span className="mx-2" aria-hidden="true">·</span>
                  <span className="font-semibold text-[var(--nyt-signal-red-ink)]">
                    {lang === 'en' ? 'Audio unavailable right now' : 'এই মুহূর্তে অডিও চালু করা যায়নি'}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = Math.max(0, elapsed - 15);
              setElapsed(next);
              if (audioRef.current) audioRef.current.currentTime = next;
            }}
            aria-label="১৫ সেকেন্ড পেছনে যান"
            className="hidden h-11 w-11 items-center justify-center rounded-sm border border-[var(--nyt-border)] text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)] sm:inline-flex"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (!isPlaying) playBroadcastChime();
              onTogglePlay();
            }}
            aria-label={isPlaying ? 'বিরতি দিন' : 'চালান'}
            className="inline-flex h-11 w-11 items-center justify-center rounded-sm bg-[var(--nyt-editorial-blue)] text-[var(--nyt-accent-ink)] transition-opacity hover:opacity-90"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              const next = Math.min(article.audioDurationSec - 1, elapsed + 15);
              setElapsed(next);
              if (audioRef.current) audioRef.current.currentTime = next;
            }}
            aria-label="১৫ সেকেন্ড সামনে যান"
            className="hidden h-11 w-11 items-center justify-center rounded-sm border border-[var(--nyt-border)] text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)] sm:inline-flex"
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onNext}
            aria-label="পরবর্তী বুলেটিন"
            className="inline-flex h-11 w-11 items-center justify-center rounded-sm border border-[var(--nyt-border)] text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)]"
          >
            <SkipForward className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={`${speed}x গতি পরিবর্তন`}
            className="hidden h-11 min-w-[44px] items-center justify-center rounded-sm border border-[var(--nyt-border)] px-2 text-xs font-semibold tabular-nums text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)] sm:inline-flex"
          >
            {speed}x
          </button>

          {liveStream?.embedUrl && onOpenLiveDock && (
            <button
              type="button"
              onClick={onOpenLiveDock}
              aria-label={lang === 'en' ? 'Switch to Live TV' : 'লাইভ টিভিতে যান'}
              className="font-bangla inline-flex h-11 shrink-0 items-center gap-1.5 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] px-2.5 text-xs font-bold text-[var(--nyt-signal-red-ink)] transition-colors hover:bg-[var(--nyt-surface)]"
            >
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{lang === 'en' ? 'Live TV' : 'লাইভ টিভি'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="প্লেয়ার বন্ধ করুন"
            className="inline-flex h-11 w-11 items-center justify-center rounded-sm border border-[var(--nyt-border)] text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
