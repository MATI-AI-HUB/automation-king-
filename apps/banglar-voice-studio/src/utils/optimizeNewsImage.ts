const HTML_AMP_RE = /&amp;/g;
const PROTHOMALO_HOST = 'media.prothomalo.com';
const BBC_HOST = 'ichef.bbci.co.uk';

/**
 * Pure responsive CDN image URL optimizer.
 * - Unescapes HTML entities (`&amp;` -> `&`) observed in RSS/OG feeds.
 * - Rewrites Prothom Alo images to WebP with target width while preserving `rect=`.
 * - Rewrites BBC iChef URLs to standard 480px/800px renditions.
 */
export function optimizeNewsImage(rawUrl: string | null | undefined, targetWidth = 800): string {
  const input = typeof rawUrl === 'string' ? rawUrl.trim().replace(HTML_AMP_RE, '&') : '';
  if (!input || input.startsWith('data:') || input.startsWith('/')) {
    return input;
  }

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return input;
  }

  if (parsed.protocol !== 'https:') {
    return input;
  }

  const host = parsed.hostname.toLowerCase();
  const safeWidth = Math.max(240, Math.min(1280, Math.round(targetWidth)));

  if (host === PROTHOMALO_HOST) {
    parsed.searchParams.set('auto', 'format,compress');
    parsed.searchParams.set('fmt', 'webp');
    parsed.searchParams.set('w', String(safeWidth));
    parsed.searchParams.delete('overlay');
    parsed.searchParams.delete('overlay_position');
    parsed.searchParams.delete('overlay_width_pct');
    parsed.searchParams.delete('ogImage');
    return parsed.toString();
  }

  if (host === BBC_HOST) {
    const bbcSize = safeWidth <= 560 ? 480 : 800;
    parsed.pathname = parsed.pathname
      .replace(/\/ace\/branded_news\/\d+\//i, `/ace/standard/${bbcSize}/`)
      .replace(/\/news\/\d+\//i, `/ace/standard/${bbcSize}/`);
    return parsed.toString();
  }

  return parsed.toString();
}
