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
      // Fallback promotion in case the load event fired before listener attachment
      setTimeout(promoteFonts, 1500);
    }
  }

  // 3. Parallel public feed bootstrap (starts before React bundle finishes evaluating)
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
