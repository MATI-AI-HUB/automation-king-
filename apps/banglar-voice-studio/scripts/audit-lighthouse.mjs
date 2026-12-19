import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import path from 'node:path';
import express from 'express';
import lighthouse from 'lighthouse';

const CHROME_PATH = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
const DIST_DIR = path.resolve(process.cwd(), 'dist');

async function startStaticProdServer(port) {
  const app = express();
  app.use(express.static(DIST_DIR));
  app.get('/api/public/feed', (_req, res) =>
    res.json({ articles: [], videos: [], epaperEditions: [], killSwitches: {} }),
  );
  app.get('/api/packages', (_req, res) => res.json({ packages: [] }));
  app.get('/api/reporter/submissions', (_req, res) => res.json({ submissions: [] }));
  app.get('/api/admin/governance', (_req, res) =>
    res.json({ roles: [], killSwitches: [], auditLogs: [] }),
  );
  app.get('/api/tv/playout', (_req, res) => res.json({ killSwitches: {}, items: [] }));
  app.get('/api/memory', (_req, res) =>
    res.json({ episodic: [], semanticEntities: [], visualPhash: [] }),
  );
  app.get('/api/scheduler', (_req, res) =>
    res.json({
      autopilotEnabled: false,
      lastArticleRunUtc: 0,
      nextArticleAtUtc: 0,
      lastVideoSlotBdt: 'None',
      currentBdtClock: '00:00',
      nextPeakVideoSlotBdt: '08:00',
      dailyPeakVideoSlots: ['08:00', '12:00', '20:00'],
      logs: [],
    }),
  );
  app.get('*', (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
  return new Promise((resolve) => {
    const srv = app.listen(port, '127.0.0.1', () => resolve(srv));
  });
}

async function run() {
  console.log('Building production dist/ for Lighthouse CI audit...');
  execSync('npm run build', { stdio: 'inherit' });

  const port = 3099;
  const server = await startStaticProdServer(port);
  const chrome = spawn(
    CHROME_PATH,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--remote-debugging-port=9222',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  try {
    await new Promise((r) => setTimeout(r, 1500));
    const runnerResult = await lighthouse(`http://127.0.0.1:${port}/`, {
      port: 9222,
      output: 'json',
      onlyCategories: ['performance', 'accessibility'],
      formFactor: 'desktop',
      screenEmulation: { mobile: false, width: 1440, height: 900, deviceScaleFactor: 1, disabled: false },
      throttlingMethod: 'provided',
    });

    const lhr = runnerResult.lhr;
    const perfScore = Math.round((lhr.categories.performance.score ?? 0) * 100);
    const a11yScore = Math.round((lhr.categories.accessibility.score ?? 0) * 100);
    const clsValue = lhr.audits['cumulative-layout-shift']?.numericValue ?? 99;
    const shiftItems = lhr.audits['layout-shift-elements']?.details?.items ?? [];

    console.log(
      `[lighthouse] Performance=${perfScore} · Accessibility=${a11yScore} · CLS=${clsValue.toFixed(4)}`,
    );
    if (clsValue > 0) {
      console.log('Layout shift elements:', JSON.stringify(shiftItems, null, 2));
    }

    assert.equal(clsValue, 0, `Expected CLS === 0.00, got ${clsValue}`);
    assert.ok(perfScore >= 95, `Expected Performance >= 95, got ${perfScore}`);
    assert.ok(a11yScore >= 95, `Expected Accessibility >= 95, got ${a11yScore}`);
    console.log('ALL LIGHTHOUSE CI ASSERTIONS PASSED (CLS === 0.00, Performance >= 95)');
  } finally {
    chrome.kill('SIGKILL');
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
