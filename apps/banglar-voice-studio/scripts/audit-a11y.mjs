import assert from 'node:assert/strict';
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright-core';
import {
  acquireEditorialAuditTarget,
  CHROME_PATH,
  DEFAULT_BASE_URL,
  openUnlockedEditorialDesk,
} from './audit-helper.mjs';

const APPS = ['Reader App', 'Reporter App', 'Studio App', 'Admin App', 'TV Playout'];

function srgbToLinear(c) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function parseRgb(str) {
  const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function relLuminance([r, g, b]) {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(fgStr, bgStr) {
  const fg = parseRgb(fgStr);
  const bg = parseRgb(bgStr);
  if (!fg || !bg) return 0;
  const l1 = relLuminance(fg);
  const l2 = relLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function checkAccessibilityAndContrast(page, label) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'])
    .analyze();

  assert.equal(
    results.violations.length,
    0,
    `axe-core violations on ${label}: ${JSON.stringify(results.violations, null, 2)}`,
  );

  const bodyColors = await page.evaluate(() => {
    const bodyCs = getComputedStyle(document.body);
    const primaryProse = [...document.querySelectorAll('.editorial-prose')].map((el) => {
      const cs = getComputedStyle(el);
      let bg = cs.backgroundColor;
      let cur = el;
      while (cur && (!bg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) {
        cur = cur.parentElement;
        if (cur) bg = getComputedStyle(cur).backgroundColor;
      }
      return {
        color: cs.color,
        bg: bg || bodyCs.backgroundColor,
      };
    });
    return {
      bodyColor: bodyCs.color,
      bodyBg: bodyCs.backgroundColor,
      primaryProse,
    };
  });

  const bodyRatio = contrastRatio(bodyColors.bodyColor, bodyColors.bodyBg);
  assert.ok(
    bodyRatio >= 7.0,
    `Body contrast ${bodyRatio.toFixed(2)} < 7.0 (WCAG AAA) on ${label}`,
  );

  let minProseRatio = bodyRatio;
  for (const item of bodyColors.primaryProse) {
    const r = contrastRatio(item.color, item.bg);
    if (r < minProseRatio) minProseRatio = r;
  }
  assert.ok(
    minProseRatio >= 7.0,
    `Editorial prose contrast ${minProseRatio.toFixed(2)} < 7.0 (WCAG AAA) on ${label}`,
  );

  console.log(
    `[axe:${label}] 0 violations · Body=${bodyRatio.toFixed(2)}:1 (WCAG AAA) · Min prose=${minProseRatio.toFixed(2)}:1`,
  );
}

async function run() {
  const target = await acquireEditorialAuditTarget(3096);
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    // 1. Audit Public Reader Portal `/` (Light, Dark, Modal + AudioPlayer + PublicPortalExtras)
    for (const mode of ['light', 'dark']) {
      await page.goto(`${DEFAULT_BASE_URL}/?theme=${mode}`, { waitUntil: 'networkidle' });
      await checkAccessibilityAndContrast(page, `public-${mode}:Reader`);
    }

    await page.goto(`${DEFAULT_BASE_URL}/?theme=light`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /অডিও বুলেটিন শুনুন/ }).click();
    await page.getByRole('region', { name: 'প্রধান সংবাদ' }).locator('h1 button').click();
    await checkAccessibilityAndContrast(page, 'public-light:Modal+AudioPlayer');

    // 2. Audit Authenticated Editorial Desk `/editorial-desk` (Gate + 5 Apps in Light & Dark)
    const deskPage = await context.newPage();
    await deskPage.goto(`${target.url}/editorial-desk?theme=light`, { waitUntil: 'networkidle' });
    await checkAccessibilityAndContrast(deskPage, 'editorial-auth-gate');

    await openUnlockedEditorialDesk(deskPage, target.url, 'studio', target.staffToken, 'theme=light');
    for (const mode of ['light', 'dark']) {
      if (mode === 'dark') {
        await deskPage.getByTestId('theme-toggle').click();
      }
      for (const appName of APPS) {
        await deskPage
          .getByRole('navigation', { name: 'Primary sections' })
          .getByRole('button', { name: appName })
          .click();
        if (appName === 'TV Playout') {
          await deskPage.waitForSelector('[data-testid="tv-queue-item-0"]');
        }
        await deskPage.waitForTimeout(250);
        await checkAccessibilityAndContrast(deskPage, `desk-${mode}:${appName}`);
      }
    }

    console.log('ALL PUBLIC & 5-APP EDITORIAL AXE-CORE & WCAG AAA CONTRAST CHECKS PASSED');
  } finally {
    await browser.close();
    await target.cleanup();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
