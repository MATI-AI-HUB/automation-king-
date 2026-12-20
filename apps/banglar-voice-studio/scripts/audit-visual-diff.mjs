import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import {
  acquireEditorialAuditTarget,
  CHROME_PATH,
  DEFAULT_BASE_URL,
  openUnlockedEditorialDesk,
} from './audit-helper.mjs';

const GOLDEN_DIR = path.resolve(process.cwd(), '.visual-regression/golden');
const CURRENT_DIR = path.resolve(process.cwd(), '.visual-regression/current');
const MAX_PIXEL_DRIFT_RATIO = 0.001;

fs.mkdirSync(GOLDEN_DIR, { recursive: true });
fs.mkdirSync(CURRENT_DIR, { recursive: true });

async function captureStates(outputDir, deskTarget) {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();

    // Pre-warm Google Fonts cache so `font-display: optional` resolves deterministically (<1ms) on all captures
    await page.goto(`${DEFAULT_BASE_URL}/?theme=light`, { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      await Promise.all([
        document.fonts.load('400 14px "Hind Siliguri"', 'বাংলার'),
        document.fonts.load('500 14px "Hind Siliguri"', 'বাংলার'),
        document.fonts.load('600 14px "Hind Siliguri"', 'বাংলার'),
        document.fonts.load('700 14px "Hind Siliguri"', 'বাংলার'),
        document.fonts.load('500 24px "Noto Serif Bengali"', 'বাংলার'),
        document.fonts.load('600 24px "Noto Serif Bengali"', 'বাংলার'),
        document.fonts.load('700 24px "Noto Serif Bengali"', 'বাংলার'),
        document.fonts.load('400 14px "Plus Jakarta Sans"', 'Banglar'),
        document.fonts.load('600 14px "Plus Jakarta Sans"', 'Banglar'),
        document.fonts.load('700 14px "Plus Jakarta Sans"', 'Banglar'),
        document.fonts.load('600 24px "Source Serif 4"', 'Banglar'),
        document.fonts.load('700 24px "Source Serif 4"', 'Banglar'),
        document.fonts.load('400 12px "JetBrains Mono"', '0123456789'),
      ]);
      await document.fonts.ready;
    });

    // 1. Public Reader Light State
    await page.goto(`${DEFAULT_BASE_URL}/?theme=light`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(outputDir, 'reader-light.png') });

    // 2. Public Reader Breaking Banner State
    await page.getByTestId('reader-breaking-banner').screenshot({
      path: path.join(outputDir, 'reader-breaking-banner.png'),
    });

    // 3. Public Reader Hover State (on lead headline button)
    const leadBtn = page.getByRole('region', { name: 'প্রধান সংবাদ' }).locator('h1 button');
    await leadBtn.hover();
    await page.waitForTimeout(80);
    await page.screenshot({ path: path.join(outputDir, 'reader-hover.png') });

    // 4. Public Reader Dark State
    await page.goto(`${DEFAULT_BASE_URL}/?theme=dark`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(outputDir, 'reader-dark.png') });

    // 5. TV D-Pad Focus State under authenticated /editorial-desk
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openUnlockedEditorialDesk(page, deskTarget.url, 'tv', deskTarget.staffToken, 'theme=dark');
    await page.waitForSelector('[data-testid="tv-queue-item-0"]');
    await page.evaluate(() => document.fonts.ready);
    await page.locator('[data-surface="tv"]').focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-testid="tv-frame-stage"] img');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(outputDir, 'tv-dpad-focus.png') });
  } finally {
    await browser.close();
  }
}

async function computePixelDriftRatio(goldenPath, currentPath) {
  const [g, c] = await Promise.all([
    sharp(goldenPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(currentPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
  ]);

  assert.equal(g.info.width, c.info.width, `Width mismatch for ${path.basename(goldenPath)}`);
  assert.equal(g.info.height, c.info.height, `Height mismatch for ${path.basename(goldenPath)}`);

  const totalPixels = g.info.width * g.info.height;
  let diffPixels = 0;
  for (let i = 0; i < g.data.length; i += 4) {
    const dr = Math.abs(g.data[i] - c.data[i]);
    const dg = Math.abs(g.data[i + 1] - c.data[i + 1]);
    const db = Math.abs(g.data[i + 2] - c.data[i + 2]);
    if (dr > 8 || dg > 8 || db > 8) {
      diffPixels += 1;
    }
  }
  return {
    diffPixels,
    totalPixels,
    ratio: diffPixels / totalPixels,
  };
}

async function run() {
  const stateFiles = [
    'reader-light.png',
    'reader-dark.png',
    'reader-hover.png',
    'tv-dpad-focus.png',
    'reader-breaking-banner.png',
  ];

  const deskTarget = await acquireEditorialAuditTarget(3094);
  try {
    const missingGolden = stateFiles.some((f) => !fs.existsSync(path.join(GOLDEN_DIR, f)));
    if (missingGolden || process.env.UPDATE_GOLDEN === '1') {
      console.log('Capturing fresh Golden Master snapshots to .visual-regression/golden/...');
      await captureStates(GOLDEN_DIR, deskTarget);
    }

    console.log('Capturing current verification pass to .visual-regression/current/...');
    await captureStates(CURRENT_DIR, deskTarget);

    for (const file of stateFiles) {
      const goldenPath = path.join(GOLDEN_DIR, file);
      const currentPath = path.join(CURRENT_DIR, file);
      const result = await computePixelDriftRatio(goldenPath, currentPath);
      console.log(
        `[visual-diff:${file}] drift=${(result.ratio * 100).toFixed(4)}% (${result.diffPixels}/${result.totalPixels} px)`,
      );
      assert.ok(
        result.ratio <= MAX_PIXEL_DRIFT_RATIO,
        `Visual regression pixel drift ${result.ratio.toFixed(5)} > ${MAX_PIXEL_DRIFT_RATIO} on ${file}`,
      );
    }

    console.log('ALL VISUAL REGRESSION PIXEL-DIFF CHECKS PASSED (<= 0.001 DRIFT)');
  } finally {
    await deskTarget.cleanup();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
