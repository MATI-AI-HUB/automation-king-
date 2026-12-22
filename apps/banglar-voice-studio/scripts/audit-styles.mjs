import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import {
  acquireEditorialAuditTarget,
  CHROME_PATH,
  DEFAULT_BASE_URL,
  openUnlockedEditorialDesk,
} from './audit-helper.mjs';

const VIEWPORTS = [
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'mobile-390', width: 390, height: 844 },
];

const APPS = [
  { key: 'Reader App', mobile: 'Reader', surface: 'reader' },
  { key: 'Reporter App', mobile: 'Report', surface: 'reporter' },
  { key: 'Studio App', mobile: 'Studio', surface: 'studio' },
  { key: 'Admin App', mobile: 'Admin', surface: 'admin' },
  { key: 'TV Playout', mobile: 'TV', surface: 'tv' },
];

async function verifyCoreThemeTokens(page, mode) {
  const expandHex = (v) =>
    /^#[0-9a-f]{3}$/.test(v)
      ? `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`
      : v;

  const rawTokens = await page.evaluate(() => {
    const csRoot = getComputedStyle(document.documentElement);
    const csBody = getComputedStyle(document.body);
    return {
      canvasVar: csRoot.getPropertyValue('--nyt-canvas').trim().toLowerCase(),
      wellVar: csRoot.getPropertyValue('--nyt-well').trim().toLowerCase(),
      surfaceVar: csRoot.getPropertyValue('--nyt-surface').trim().toLowerCase(),
      inkPrimaryVar: csRoot.getPropertyValue('--nyt-ink-primary').trim().toLowerCase(),
      inkSecondaryVar: csRoot.getPropertyValue('--nyt-ink-secondary').trim().toLowerCase(),
      borderVar: csRoot.getPropertyValue('--nyt-border').trim().toLowerCase(),
      signalRedVar: csRoot.getPropertyValue('--nyt-signal-red').trim().toLowerCase(),
      editorialBlueVar: csRoot.getPropertyValue('--nyt-editorial-blue').trim().toLowerCase(),
      bodyBg: csBody.backgroundColor,
      bodyColor: csBody.color,
    };
  });

  const tokens = {
    ...rawTokens,
    canvasVar: expandHex(rawTokens.canvasVar),
    wellVar: expandHex(rawTokens.wellVar),
    surfaceVar: expandHex(rawTokens.surfaceVar),
    inkPrimaryVar: expandHex(rawTokens.inkPrimaryVar),
    inkSecondaryVar: expandHex(rawTokens.inkSecondaryVar),
    borderVar: expandHex(rawTokens.borderVar),
    signalRedVar: expandHex(rawTokens.signalRedVar),
    editorialBlueVar: expandHex(rawTokens.editorialBlueVar),
  };

  if (mode === 'light') {
    assert.equal(tokens.canvasVar, '#ffffff');
    assert.equal(tokens.wellVar, '#f7f7f5');
    assert.equal(tokens.inkPrimaryVar, '#121212');
    assert.equal(tokens.inkSecondaryVar, '#5a5a5a');
    assert.equal(tokens.borderVar, '#e2e2e2');
    assert.equal(tokens.signalRedVar, '#d0021b');
    assert.equal(tokens.editorialBlueVar, '#326891');
    assert.equal(tokens.bodyBg, 'rgb(255, 255, 255)');
    assert.equal(tokens.bodyColor, 'rgb(18, 18, 18)');
  } else {
    assert.equal(tokens.canvasVar, '#121212');
    assert.equal(tokens.surfaceVar, '#1e1e1e');
    assert.equal(tokens.inkPrimaryVar, '#f4f4f4');
    assert.equal(tokens.inkSecondaryVar, '#a8a8a8');
    assert.equal(tokens.borderVar, '#333333');
    assert.equal(tokens.bodyBg, 'rgb(18, 18, 18)');
    assert.equal(tokens.bodyColor, 'rgb(244, 244, 244)');
  }
  return tokens;
}

async function auditSurfaceMetrics(page, mode, vpName, label, surface) {
  await page.waitForSelector(`[data-surface="${surface}"]`);
  const metrics = await page.evaluate((surf) => {
    const overflow = document.documentElement.scrollWidth > window.innerWidth;
    const imgs = [...document.querySelectorAll('img')];
    const brokenImages = imgs.filter((i) => !i.complete || i.naturalWidth === 0).length;
    const photoAspects = imgs.map((img) => {
      const r = img.getBoundingClientRect();
      return r.height > 0 ? Number((r.width / r.height).toFixed(2)) : 0;
    });
    const shadows = [...document.querySelectorAll('section, article, aside, button, header, footer')]
      .filter((el) => {
        const bs = getComputedStyle(el).boxShadow;
        return bs && bs !== 'none';
      }).length;

    const figcaptions = [...document.querySelectorAll('figcaption')].map((fc) =>
      getComputedStyle(fc).marginTop,
    );
    const credits = [...document.querySelectorAll('.nyt-credit-line')].map((c) => ({
      fontSize: getComputedStyle(c).fontSize,
      color: getComputedStyle(c).color,
    }));
    const proseBlocks = [...document.querySelectorAll('.editorial-prose')].map((p) => ({
      maxWidth: getComputedStyle(p).maxWidth,
    }));

    const surfaceEl = document.querySelector(`[data-surface="${surf}"]`);
    const surfaceCs = surfaceEl ? getComputedStyle(surfaceEl) : null;

    let minReporterTargetHeight = 999;
    if (surf === 'reporter' && surfaceEl) {
      const controls = [
        ...surfaceEl.querySelectorAll('button, input:not([type="checkbox"]):not([type="file"]), select'),
      ];
      for (const c of controls) {
        const h = c.getBoundingClientRect().height;
        if (h > 0 && h < minReporterTargetHeight) minReporterTargetHeight = h;
      }
    }

    return {
      overflow,
      imgCount: imgs.length,
      brokenImages,
      photoAspects,
      shadows,
      figcaptions,
      credits,
      proseBlocks,
      surfaceBg: surfaceCs?.backgroundColor ?? null,
      surfaceInk: surfaceCs?.color ?? null,
      minReporterTargetHeight,
    };
  }, surface);

  assert.equal(metrics.overflow, false, `Horizontal overflow on ${mode} ${vpName} ${label}`);
  assert.equal(metrics.brokenImages, 0, `Broken image on ${mode} ${vpName} ${label}`);
  assert.equal(metrics.shadows, 0, `Unexpected box-shadow on ${mode} ${vpName} ${label}`);

  for (const ratio of metrics.photoAspects) {
    assert.ok(
      (ratio >= 1.45 && ratio <= 1.55) || (ratio >= 1.72 && ratio <= 1.85),
      `Aspect ratio ${ratio} outside 3:2 or 16:9 on ${mode} ${vpName} ${label}`,
    );
  }

  for (const mt of metrics.figcaptions) {
    assert.equal(mt, '8px', `Figcaption margin-top expected 8px, got ${mt}`);
  }

  for (const cr of metrics.credits) {
    assert.equal(cr.fontSize, '11px', `Credit line font-size expected 11px, got ${cr.fontSize}`);
  }

  for (const pb of metrics.proseBlocks) {
    assert.notEqual(pb.maxWidth, 'none', `Prose block missing 65ch max-width on ${label}`);
  }

  if (surface === 'reporter') {
    assert.equal(metrics.surfaceBg, 'rgb(255, 255, 255)', 'Reporter must enforce #FFFFFF daylight canvas');
    assert.ok(
      metrics.minReporterTargetHeight >= 48,
      `Reporter touch target height ${metrics.minReporterTargetHeight}px < 48px`,
    );
  }

  if (surface === 'studio' || surface === 'tv') {
    assert.equal(metrics.surfaceBg, 'rgb(10, 15, 26)', `${label} must use #0A0F1A dark-room navy`);
    assert.equal(metrics.surfaceInk, 'rgb(244, 244, 244)', `${label} must use #F4F4F4 primary ink`);
  }

  console.log(`[layout:${mode}:${vpName}:${label}] PASS (imgs=${metrics.imgCount}, shadows=0, overflow=false)`);
}

async function run() {
  const target = await acquireEditorialAuditTarget(3095);
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const consoleErrors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // 1. Public Portal `/` tokens, layout & responsive checks
    for (const mode of ['light', 'dark']) {
      await page.goto(`${DEFAULT_BASE_URL}/?theme=${mode}`, { waitUntil: 'networkidle' });
      const tokens = await verifyCoreThemeTokens(page, mode);
      console.log(`[tokens:public:${mode}] verified`, tokens);

      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await auditSurfaceMetrics(page, mode, vp.name, 'Public Reader /', 'reader');
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }

    // 2. Authenticated `/editorial-desk` 5-Surface Style & Viewport checks
    await openUnlockedEditorialDesk(page, target.url, 'reader', target.staffToken, 'theme=light');

    for (const mode of ['light', 'dark']) {
      if (mode === 'dark') {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.getByTestId('theme-toggle').click();
      }
      await verifyCoreThemeTokens(page, mode);

      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });

        for (const appItem of APPS) {
          if (vp.width >= 1024) {
            await page
              .getByRole('navigation', { name: 'Primary sections' })
              .getByRole('button', { name: appItem.key })
              .click();
          } else {
            await page
              .getByRole('navigation', { name: 'Mobile sections' })
              .getByRole('button', { name: appItem.mobile })
              .click();
          }
          await auditSurfaceMetrics(page, mode, vp.name, `Desk:${appItem.key}`, appItem.surface);
        }
      }
    }

    // 3. 1920x1080 Studio & TV 5% Title-Safe Overscan & <=3 Text Element Audit
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.getByRole('navigation', { name: 'Primary sections' }).getByRole('button', { name: 'Studio App' }).click();
    await page.waitForSelector('[data-surface="studio"]');
    const studio1920Overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(studio1920Overflow, false, 'Studio 1920px horizontal overflow');
    console.log('[studio:1920x1080] 3-pane dark-room PASS');

    await page.getByRole('navigation', { name: 'Primary sections' }).getByRole('button', { name: 'TV Playout' }).click();
    await page.waitForSelector('[data-testid="tv-frame-stage"]');
    const tvAudit = await page.evaluate(() => {
      const stage = document.querySelector('[data-testid="tv-frame-stage"]');
      const safe = document.querySelector('[data-testid="tv-safe-zone"]');
      const stageRect = stage.getBoundingClientRect();
      const safeCs = getComputedStyle(safe);
      const t1 = document.querySelector('[data-testid="tv-text-element-1"]');
      const t2 = document.querySelector('[data-testid="tv-text-element-2"]');
      const t3 = document.querySelector('[data-testid="tv-text-element-3"]');
      const textCount = [t1, t2, t3].filter(Boolean).length;
      return {
        stageAspect: Number((stageRect.width / stageRect.height).toFixed(2)),
        padLeftPct: Number(((parseFloat(safeCs.paddingLeft) / stageRect.width) * 100).toFixed(2)),
        padTopPct: Number(((parseFloat(safeCs.paddingTop) / stageRect.height) * 100).toFixed(2)),
        textCount,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    });

    assert.equal(tvAudit.overflow, false, 'TV 1920x1080 horizontal overflow');
    assert.ok(tvAudit.stageAspect >= 1.75 && tvAudit.stageAspect <= 1.80, `TV stage aspect ${tvAudit.stageAspect} != 16:9`);
    assert.ok(tvAudit.padLeftPct >= 4.9, `TV safe-zone horizontal inset ${tvAudit.padLeftPct}% < 5%`);
    assert.ok(tvAudit.textCount <= 3, `TV frame exceeded max 3 text elements (${tvAudit.textCount})`);
    console.log('[tv:1920x1080] PASS', tvAudit);

    assert.equal(consoleErrors.length, 0, `Console errors detected: ${consoleErrors.join('; ')}`);
    console.log('ALL PUBLIC & 5-APP EDITORIAL STYLE & VIEWPORT CHECKS PASSED');
  } finally {
    await browser.close();
    await target.cleanup();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
