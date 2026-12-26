import { useEffect, useState } from 'react';

export const BRAND_FALLBACK_IMAGE = '/brand-fallback.svg';

interface SafeNewsImageProps {
  src?: string | null;
  alt: string;
  width?: number;
  height?: number;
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
  priority = false,
  className = 'nyt-photojournalism h-full w-full object-cover',
  fallbackClassName = 'h-full w-full object-cover',
  onFallback,
}: SafeNewsImageProps) {
  const cleanSrc = typeof src === 'string' ? src.trim() : '';
  const initialBroken = !cleanSrc;
  const [failed, setFailed] = useState(initialBroken);

  useEffect(() => {
    setFailed(!cleanSrc);
  }, [cleanSrc]);

  const resolvedSrc = failed || !cleanSrc ? BRAND_FALLBACK_IMAGE : cleanSrc;
  const isFallback = failed || !cleanSrc;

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
        if (!failed) {
          setFailed(true);
          onFallback?.();
        }
      }}
      className={isFallback ? fallbackClassName : className}
    />
  );
}
