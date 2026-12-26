const HTML_AMP_RE = /&amp;/g;
const PROTHOMALO_HOST = 'media.prothomalo.com';
const BBC_HOST = 'ichef.bbci.co.uk';
const ALJAZEERA_HOST_SUFFIX = 'aljazeera.com';

/**
 * Pure responsive CDN image URL optimizer.
 * - Unescapes HTML entities (`&amp;` -> `&`) observed in RSS/OG feeds.
 * - Rewrites Prothom Alo images to compressed WebP (720px hero / 460px card, q=75) while preserving `rect=`.
 * - Rewrites Al Jazeera WordPress uploads to 800x528 (hero) / 640x422 (card) with quality=75 & strip=all.
 * - Rewrites BBC iChef URLs to standard 480px/800px renditions.
 */
export function optimizeNewsImage(rawUrl: string | null | undefined, targetWidth = 720): string {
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
    const prothomAloWidth = safeWidth >= 600 ? 720 : 460;
    parsed.searchParams.set('auto', 'format,compress');
    parsed.searchParams.set('fmt', 'webp');
    parsed.searchParams.set('w', String(prothomAloWidth));
    parsed.searchParams.set('q', '75');
    parsed.searchParams.delete('overlay');
    parsed.searchParams.delete('overlay_position');
    parsed.searchParams.delete('overlay_width_pct');
    parsed.searchParams.delete('ogImage');
    return parsed.toString();
  }

  if (
    (host === ALJAZEERA_HOST_SUFFIX || host.endsWith(`.${ALJAZEERA_HOST_SUFFIX}`)) &&
    parsed.pathname.includes('/wp-content/uploads/')
  ) {
    const ajWidth = safeWidth >= 680 ? 800 : 640;
    const ajHeight = Math.round(ajWidth * 0.66);
    parsed.searchParams.set('resize', `${ajWidth},${ajHeight}`);
    parsed.searchParams.set('quality', '75');
    parsed.searchParams.set('strip', 'all');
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
