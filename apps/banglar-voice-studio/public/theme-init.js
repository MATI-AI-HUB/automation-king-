(function () {
  // 1. Zero-FOUC theme initialization (strictly external for CSP script-src 'self')
  try {
    if (localStorage.getItem('bvai-theme') === 'dark') {
      document.documentElement.classList.add('dark');
    }
  } catch (_e) {
    // Storage unavailable (private browsing / restricted context)
  }

  // 2. Non-blocking Google Fonts activation without inline onload event handlers
  var promoteFonts = function () {
    var link = document.getElementById('bv-fonts-css');
    if (link && link.media !== 'all') {
      link.media = 'all';
    }
  };
  var fontLink = document.getElementById('bv-fonts-css');
  if (fontLink) {
    if (fontLink.sheet) {
      promoteFonts();
    } else {
      fontLink.addEventListener('load', promoteFonts, { once: true });
      setTimeout(promoteFonts, 1500);
    }
  }

  // Lightweight hero CDN optimizer matching src/utils/optimizeNewsImage.ts
  var optimizeHeroUrl = function (rawUrl, targetWidth) {
    if (typeof rawUrl !== 'string') return '';
    var cleaned = rawUrl.trim().replace(/&amp;/g, '&');
    if (!cleaned || cleaned.indexOf('https://') !== 0) return '';
    if (/\/api\/brand-card(?:\?|$|\/)/i.test(cleaned)) return '';
    if (/\.(?:pdf|djvu|svg|tif|tiff)(?:\?|$|\/)/i.test(cleaned)) return '';
    try {
      var u = new URL(cleaned);
      var host = u.hostname.toLowerCase();
      var safeWidth = Math.max(240, Math.min(1280, Math.round(targetWidth)));
      if (host === 'media.prothomalo.com') {
        var paWidth = safeWidth >= 600 ? 720 : 460;
        u.searchParams.set('auto', 'format,compress');
        u.searchParams.set('fmt', 'webp');
        u.searchParams.set('w', String(paWidth));
        u.searchParams.set('q', '75');
        u.searchParams.delete('overlay');
        u.searchParams.delete('overlay_position');
        u.searchParams.delete('overlay_width_pct');
        u.searchParams.delete('ogImage');
        return u.toString();
      }
      if (
        (host === 'aljazeera.com' || host.slice(-14) === '.aljazeera.com') &&
        u.pathname.indexOf('/wp-content/uploads/') !== -1
      ) {
        var ajWidth = safeWidth >= 680 ? 800 : 640;
        var ajHeight = Math.round(ajWidth * 0.66);
        u.searchParams.set('resize', ajWidth + ',' + ajHeight);
        u.searchParams.set('quality', '75');
        u.searchParams.set('strip', 'all');
        return u.toString();
      }
      if (host === 'ichef.bbci.co.uk') {
        var bbcSize = safeWidth <= 560 ? 480 : 800;
        u.pathname = u.pathname
          .replace(/\/ace\/branded_news\/\d+\//i, '/ace/standard/' + bbcSize + '/')
          .replace(/\/news\/\d+\//i, '/ace/standard/' + bbcSize + '/');
        return u.toString();
      }
      return u.toString();
    } catch (_err) {
      return '';
    }
  };

  var preloadLeadHeroImage = function (data) {
    try {
      if (!data || typeof document === 'undefined' || !document.head) return;
      var list = Array.isArray(data.articles) && data.articles.length > 0
        ? data.articles
        : Array.isArray(data.items)
          ? data.items
          : [];
      if (!list.length) return;
      var lead = list[0];
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        var hasBn = /[\u0980-\u09FF]/.test(String(item.headline || item.title || ''));
        var hasBody = Array.isArray(item.bodyParagraphs) && item.bodyParagraphs.length > 0;
        if (hasBn && hasBody) {
          lead = item;
          break;
        }
      }
      var rawImg = lead && (lead.imageUrl || lead.image_url || lead.image || lead.featured_image || '');
      var href = optimizeHeroUrl(rawImg, 720);
      if (!href) return;
      if (document.querySelector('link[rel="preload"][as="image"][href="' + href.replace(/"/g, '\\"') + '"]')) {
        return;
      }
      var preload = document.createElement('link');
      preload.rel = 'preload';
      preload.as = 'image';
      preload.href = href;
      preload.setAttribute('fetchpriority', 'high');
      preload.setAttribute('referrerpolicy', 'no-referrer');
      document.head.appendChild(preload);
    } catch (_err) {
      // Non-fatal preload optimization
    }
  };

  // 3. Parallel public feed bootstrap + early LCP hero image preload
  try {
    var path = window.location.pathname || '/';
    var isDesk = path === '/editorial-desk' || path.indexOf('/editorial-desk/') === 0;
    if (!isDesk && typeof window.fetch === 'function' && !window.__BV_FEED_PROMISE__) {
      var controller = typeof AbortController === 'function' ? new AbortController() : null;
      var timeoutId = controller
        ? setTimeout(function () {
            controller.abort();
          }, 12000)
        : null;
      window.__BV_FEED_PROMISE__ = window
        .fetch('/api/public/feed', {
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
          signal: controller ? controller.signal : undefined,
        })
        .then(function (res) {
          return res.ok ? res.json() : null;
        })
        .then(function (data) {
          if (data && (path === '/' || path === '')) {
            preloadLeadHeroImage(data);
          }
          return data;
        })
        .catch(function () {
          return null;
        })
        .finally(function () {
          if (timeoutId) clearTimeout(timeoutId);
        });
    }
  } catch (_err) {
    // React App.tsx will fetch normally as fallback
  }
})();
