import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Link2, Pause, Volume2 } from 'lucide-react';

export type ReaderFontSize = 'sm' | 'md' | 'lg';

interface ReaderUtilityBarProps {
  title: string;
  bodyText: string;
  shareUrl: string;
  lang: 'bn' | 'en';
  fontSize: ReaderFontSize;
  onChangeFontSize: (next: ReaderFontSize) => void;
  sticky?: boolean;
}

function pickVoice(targetLang: 'bn' | 'en'): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  if (targetLang === 'bn') {
    return (
      voices.find((v) => v.lang.toLowerCase() === 'bn-bd') ??
      voices.find((v) => v.lang.toLowerCase() === 'bn-in') ??
      voices.find((v) => v.lang.toLowerCase().startsWith('bn')) ??
      null
    );
  }
  return (
    voices.find((v) => v.lang.toLowerCase() === 'en-gb') ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en')) ??
    null
  );
}

export function ReaderUtilityBar({
  title,
  bodyText,
  shareUrl,
  lang,
  fontSize,
  onChangeFontSize,
  sticky = true,
}: ReaderUtilityBarProps) {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [ttsUnsupported, setTtsUnsupported] = useState(false);
  const [copied, setCopied] = useState(false);
  const mountedRef = useRef(true);

  const stopSpeech = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (mountedRef.current) setIsSpeaking(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    stopSpeech();
  }, [title, shareUrl, stopSpeech]);

  const handleToggleTts = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setTtsUnsupported(true);
      return;
    }
    if (isSpeaking) {
      stopSpeech();
      return;
    }
    window.speechSynthesis.cancel();
    const spoken = `${title}. ${bodyText}`.replace(/\s+/g, ' ').trim().slice(0, 3500);
    if (!spoken) return;
    const utterance = new SpeechSynthesisUtterance(spoken);
    const hasBangla = /[\u0980-\u09FF]/.test(spoken);
    const targetLang: 'bn' | 'en' = hasBangla ? 'bn' : lang;
    utterance.lang = targetLang === 'bn' ? 'bn-BD' : 'en-GB';
    const voice = pickVoice(targetLang);
    if (voice) utterance.voice = voice;
    utterance.rate = targetLang === 'bn' ? 0.96 : 1.0;
    utterance.onstart = () => {
      if (mountedRef.current) setIsSpeaking(true);
    };
    utterance.onend = () => {
      if (mountedRef.current) setIsSpeaking(false);
    };
    utterance.onerror = () => {
      if (mountedRef.current) setIsSpeaking(false);
    };
    window.speechSynthesis.speak(utterance);
  };

  const handleCopyLink = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      } else {
        const ta = document.createElement('textarea');
        ta.value = shareUrl;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
    } catch {
      // Clipboard blocked in restricted sandbox
    }
    setCopied(true);
    window.setTimeout(() => {
      if (mountedRef.current) setCopied(false);
    }, 2400);
  };

  const encodedUrl = encodeURIComponent(shareUrl);
  const encodedText = encodeURIComponent(title);

  return (
    <div
      data-testid="reader-utility-bar"
      className={`border-y border-[var(--nyt-border)] bg-[var(--nyt-canvas)]/98 py-2.5 backdrop-blur-sm ${
        sticky ? 'sticky top-[46px] z-30' : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {/* Left: One-tap Bangla TTS & Font-Size Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleTts}
            aria-pressed={isSpeaking}
            title={
              ttsUnsupported
                ? lang === 'en'
                  ? 'Speech playback is not supported in this browser'
                  : 'এই ব্রাউজারে অডিও পাঠ সমর্থিত নয়'
                : undefined
            }
            className={`font-bangla inline-flex min-h-[38px] items-center gap-2 rounded-sm border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
              isSpeaking
                ? 'border-[var(--nyt-signal-red)] bg-[var(--nyt-signal-red)] text-white'
                : 'border-[var(--nyt-editorial-blue)] bg-[var(--nyt-editorial-blue)] text-[var(--nyt-accent-ink)] hover:opacity-90'
            }`}
          >
            {isSpeaking ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {isSpeaking
                ? lang === 'en'
                  ? 'Stop'
                  : 'থামান'
                : lang === 'en'
                  ? 'Listen'
                  : 'শুনুন'}
            </span>
          </button>

          {isSpeaking && (
            <span
              role="status"
              className="font-bangla inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--nyt-signal-red-ink)]"
            >
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-[var(--nyt-signal-red)] animate-pulse"
              />
              <span>{lang === 'en' ? 'Reading aloud' : 'পাঠ চলছে'}</span>
            </span>
          )}

          <div
            role="group"
            aria-label={lang === 'en' ? 'Article font size' : 'লেখার আকার'}
            className="inline-flex items-center rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-well)] p-0.5"
          >
            {(
              [
                { key: 'sm', labelBn: 'অ-', labelEn: 'A-', title: 'ছোট ফন্ট' },
                { key: 'md', labelBn: 'অ', labelEn: 'A', title: 'স্বাভাবিক ফন্ট' },
                { key: 'lg', labelBn: 'অ+', labelEn: 'A+', title: 'বড় ফন্ট' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => onChangeFontSize(opt.key)}
                aria-pressed={fontSize === opt.key}
                title={opt.title}
                className={`font-bangla min-h-[32px] min-w-[34px] rounded-sm px-2 text-xs font-semibold transition-colors ${
                  fontSize === opt.key
                    ? 'bg-[var(--nyt-ink-primary)] text-[var(--nyt-canvas)]'
                    : 'text-[var(--nyt-ink-secondary)] hover:text-[var(--nyt-ink-primary)]'
                }`}
              >
                {lang === 'en' ? opt.labelEn : opt.labelBn}
              </button>
            ))}
          </div>
        </div>

        {/* Right: One-tap Copy Link & Social Shares */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopyLink}
            className="font-bangla inline-flex min-h-[38px] items-center gap-1.5 rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--nyt-ink-primary)] whitespace-nowrap transition-colors hover:border-[var(--nyt-border-strong)]"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[var(--nyt-editorial-blue-ink)]" aria-hidden="true" />
            ) : (
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {copied
                ? lang === 'en'
                  ? 'Copied!'
                  : 'লিংক কপি হয়েছে'
                : lang === 'en'
                  ? 'Copy Link'
                  : 'লিংক'}
            </span>
          </button>

          <a
            href={`https://wa.me/?text=${encodedText}%20${encodedUrl}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={lang === 'en' ? 'Share on WhatsApp' : 'হোয়াটসঅ্যাপে শেয়ার করুন'}
            className="font-bangla inline-flex min-h-[38px] items-center rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--nyt-ink-primary)] whitespace-nowrap hover:border-[var(--nyt-border-strong)]"
          >
            WhatsApp
          </a>
          <a
            href={`https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={lang === 'en' ? 'Share on Facebook' : 'ফেসবুকে শেয়ার করুন'}
            className="font-bangla inline-flex min-h-[38px] items-center rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--nyt-ink-primary)] whitespace-nowrap hover:border-[var(--nyt-border-strong)]"
          >
            Facebook
          </a>
          <a
            href={`https://twitter.com/intent/tweet?url=${encodedUrl}&text=${encodedText}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={lang === 'en' ? 'Share on X' : 'এক্স-এ শেয়ার করুন'}
            className="font-bangla inline-flex min-h-[38px] items-center rounded-sm border border-[var(--nyt-border)] bg-[var(--nyt-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--nyt-ink-primary)] whitespace-nowrap hover:border-[var(--nyt-border-strong)]"
          >
            X
          </a>
        </div>
      </div>

      {copied && (
        <div
          role="status"
          aria-live="polite"
          className="font-bangla mt-2 text-[11px] font-semibold text-[var(--nyt-editorial-blue-ink)]"
        >
          {lang === 'en'
            ? 'Article link copied to clipboard.'
            : 'প্রতিবেদনের লিংক ক্লিপবোর্ডে কপি হয়েছে।'}
        </div>
      )}
    </div>
  );
}
