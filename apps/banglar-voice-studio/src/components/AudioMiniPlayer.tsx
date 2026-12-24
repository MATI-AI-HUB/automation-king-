import { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
  Volume2,
  X,
} from 'lucide-react';
import type { NewsArticle } from '../data/newsroomData';

interface AudioMiniPlayerProps {
  article: NewsArticle | null;
  isPlaying: boolean;
  lang?: 'bn' | 'en';
  onTogglePlay: () => void;
  onNext: () => void;
  onClose: () => void;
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
  lang = 'bn',
  onTogglePlay,
  onNext,
  onClose,
}: AudioMiniPlayerProps) {
  const [elapsed, setElapsed] = useState(0);
  const [speed, setSpeed] = useState<1 | 1.25 | 1.5>(1);
  const [voiceActive, setVoiceActive] = useState(false);
  const prevArticleId = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!article) return;
    if (prevArticleId.current !== article.id) {
      prevArticleId.current = article.id;
      setElapsed(0);
      if (isPlaying) {
        playBroadcastChime();
      }
    }
  }, [article, isPlaying]);

  useEffect(() => {
    if (!article) return;

    if (article.audioUrl) {
      const el = audioRef.current;
      if (el) {
        el.playbackRate = speed;
        if (isPlaying) {
          el.play().then(() => setVoiceActive(true)).catch(() => setVoiceActive(false));
        } else {
          el.pause();
          setVoiceActive(false);
        }
      }
      return;
    }

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      if (isPlaying) {
        const utterance = new SpeechSynthesisUtterance(article.anchorScriptBn);
        const voices = window.speechSynthesis.getVoices();
        const bnVoice = voices.find((v) => v.lang.startsWith('bn'));
        if (bnVoice) {
          utterance.voice = bnVoice;
          utterance.lang = bnVoice.lang;
        } else {
          utterance.lang = 'bn-BD';
        }
        utterance.rate = speed;
        utterance.onstart = () => setVoiceActive(true);
        utterance.onend = () => setVoiceActive(false);
        utterance.onerror = () => setVoiceActive(false);
        try {
          window.speechSynthesis.speak(utterance);
        } catch {
          setVoiceActive(false);
        }
      } else {
        setVoiceActive(false);
      }
    }

    return () => {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [article, isPlaying, speed]);

  useEffect(() => {
    if (!article || !isPlaying || article.audioUrl) return;
    const interval = window.setInterval(() => {
      setElapsed((prev) => prev + speed * 0.5);
    }, 500);
    return () => window.clearInterval(interval);
  }, [article, isPlaying, speed]);

  useEffect(() => {
    if (!article || !isPlaying || article.audioUrl) return;
    if (elapsed >= article.audioDurationSec) {
      setElapsed(0);
      onNext();
    }
  }, [article, isPlaying, elapsed, onNext]);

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

  if (!article) return null;

  const progressPct = Math.min(
    100,
    Math.round((elapsed / Math.max(1, article.audioDurationSec)) * 100),
  );

  const cycleSpeed = () => {
    setSpeed((prev) => (prev === 1 ? 1.25 : prev === 1.25 ? 1.5 : 1));
  };

  return (
    <aside
      aria-label={lang === 'en' ? 'Broadcast Audio Player' : 'এআই সংবাদ অডিও প্লেয়ার'}
      className="fixed inset-x-0 bottom-0 z-50 border-t-2 border-[var(--nyt-border-strong)] bg-[var(--nyt-canvas)]"
    >
      {article.audioUrl && (
        <audio
          ref={audioRef}
          src={article.audioUrl}
          onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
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
              {article.headline}
            </p>
            <p className="font-bangla truncate text-xs text-[var(--nyt-ink-secondary)]">
              <span>{lang === 'en' ? 'Banglar Voice Audio Bulletin' : 'বাংলার ভয়েস অডিও বুলেটিন'}</span>
              <span className="mx-2" aria-hidden="true">·</span>
              <span className="font-mono-code tabular-nums">
                {formatBanglaTime(elapsed)} / {article.audioDurationLabel}
              </span>
              {voiceActive && (
                <>
                  <span className="mx-2" aria-hidden="true">·</span>
                  <span className="font-semibold text-[var(--nyt-signal-red-ink)]">
                    {lang === 'en' ? 'On Air' : 'অডিও চালু'}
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
            className="hidden h-10 w-10 items-center justify-center rounded-sm border border-[var(--nyt-border)] text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)] sm:inline-flex"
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
            className="inline-flex h-10 w-10 items-center justify-center rounded-sm bg-[var(--nyt-editorial-blue)] text-[var(--nyt-accent-ink)] transition-opacity hover:opacity-90"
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
            className="hidden h-10 w-10 items-center justify-center rounded-sm border border-[var(--nyt-border)] text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)] sm:inline-flex"
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onNext}
            aria-label="পরবর্তী বুলেটিন"
            className="inline-flex h-10 w-10 items-center justify-center rounded-sm border border-[var(--nyt-border)] text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)]"
          >
            <SkipForward className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={cycleSpeed}
            aria-label={`${speed}x গতি পরিবর্তন`}
            className="hidden h-10 min-w-[44px] items-center justify-center rounded-sm border border-[var(--nyt-border)] px-2 text-xs font-semibold tabular-nums text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)] sm:inline-flex"
          >
            {speed}x
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="প্লেয়ার বন্ধ করুন"
            className="inline-flex h-10 w-10 items-center justify-center rounded-sm border border-[var(--nyt-border)] text-[var(--nyt-ink-primary)] transition-colors hover:bg-[var(--nyt-well)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}
