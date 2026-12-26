import { useEffect, useMemo, useState } from 'react';
import { optimizeNewsImage } from '../utils/optimizeNewsImage';

// Inline branded SVG data-URI fallback: zero extra HTTP request, zero broken images
export const BRAND_FALLBACK_IMAGE =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">' +
      '<defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">' +
      '<stop offset="0%" stop-color="#0A0F1A"/><stop offset="100%" stop-color="#141C2B"/>' +
      '</linearGradient></defs>' +
      '<rect width="1280" height="720" fill="url(#g)"/>' +
      '<rect x="44" y="44" width="1192" height="632" fill="none" stroke="rgba(212,175,55,0.35)" stroke-width="1.5"/>' +
      '<rect x="614" y="232" width="52" height="4" fill="#D9232E"/>' +
      '<text x="640" y="346" text-anchor="middle" fill="#F4F4F4" font-family="Georgia,serif" font-size="62" font-weight="700">বাংলার ভয়েস</text>' +
      '<text x="640" y="406" text-anchor="middle" fill="#D4AF37" font-family="Georgia,serif" font-size="24" font-weight="600" letter-spacing="6">BANGLAR VOICE · 24NEWS</text>' +
      '</svg>',
  );

interface SafeNewsImageProps {
  src?: string | null;
  alt: string;
  width?: number;
  height?: number;
  targetWidth?: number;
  priority?: boolean;
  className?: string;
  fallbackClassName?: string;
  onFallback?: () => void;
}

export function SafeNewsImage({
  src,
  alt,
  width = 1280,
  height = 720,
  targetWidth,
  priority = false,
  className = 'nyt-photojournalism h-full w-full object-cover',
  fallbackClassName = 'h-full w-full object-cover',
  onFallback,
}: SafeNewsImageProps) {
  const effectiveWidth = targetWidth ?? (priority ? 800 : 480);
  const rawClean = useMemo(
    () => (typeof src === 'string' ? src.trim().replace(/&amp;/g, '&') : ''),
    [src],
  );
  const optimized = useMemo(
    () => optimizeNewsImage(rawClean, effectiveWidth),
    [rawClean, effectiveWidth],
  );

  // Stage 0: optimized CDN URL, Stage 1: raw original URL (if different), Stage 2: inline branded SVG
  const [stage, setStage] = useState<0 | 1 | 2>(() => (!rawClean ? 2 : 0));

  useEffect(() => {
    setStage(!rawClean ? 2 : 0);
  }, [rawClean, effectiveWidth]);

  const resolvedSrc =
    stage === 2 || !rawClean
      ? BRAND_FALLBACK_IMAGE
      : stage === 1
        ? rawClean
        : optimized || rawClean;
  const isFallback = stage === 2 || !rawClean;

  return (
    <img
      src={resolvedSrc}
      alt={alt || 'বাংলার ভয়েস সংবাদ চিত্র'}
      width={width}
      height={height}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      fetchPriority={priority ? 'high' : undefined}
      referrerPolicy="no-referrer"
      data-fallback={isFallback ? 'true' : undefined}
      onError={() => {
        if (stage === 0 && rawClean && optimized !== rawClean) {
          setStage(1);
        } else if (stage !== 2) {
          setStage(2);
          onFallback?.();
        }
      }}
      className={isFallback ? fallbackClassName : className}
    />
  );
}
