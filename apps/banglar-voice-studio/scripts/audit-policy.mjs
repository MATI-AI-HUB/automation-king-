import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import {
  acquireEditorialAuditTarget,
  CHROME_PATH,
  DEFAULT_BASE_URL,
  openUnlockedEditorialDesk,
} from './audit-helper.mjs';

const IP_VIOLATION_REGEX = /\b(new\s+york\s+times|nytimes|cheltenham|karnak|imperial\s+bt)\b/i;

async function postJson(baseUrl, urlPath, body, headers = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function run() {
  console.log('1. Testing Public vs Editorial Authority Separation on live server...');

  // Unauthenticated calls to protected editorial endpoints MUST return 401
  for (const endpoint of [
    '/api/admin/governance',
    '/api/reporter/submissions',
    '/api/tv/playout',
    '/api/packages',
  ]) {
    const res = await fetch(`${DEFAULT_BASE_URL}${endpoint}`);
    assert.equal(
      res.status,
      401,
      `Expected HTTP 401 for unauthenticated GET ${endpoint}, got ${res.status}`,
    );
  }
  const unauthProd = await postJson(DEFAULT_BASE_URL, '/api/pipeline/produce', {
    topicQuery: 'test',
  });
  assert.equal(unauthProd.status, 401, 'Expected HTTP 401 for unauthenticated POST /api/pipeline/produce');

  const healthRes = await fetch(`${DEFAULT_BASE_URL}/api/health`);
  assert.equal(healthRes.status, 200, 'Expected HTTP 200 on /api/health');
  const feedRes = await fetch(`${DEFAULT_BASE_URL}/api/public/feed`);
  assert.equal(feedRes.status, 200, 'Expected HTTP 200 on /api/public/feed');
  console.log('[api:public-vs-editorial-separation] PASS (unauth=401, public=200)');

  const target = await acquireEditorialAuditTarget(3097);
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  try {
    const staffHeaders = { 'X-BVAI-Staff-Token': target.staffToken };

    // 2. Server-Side Editorial Policy Gates & RBAC Enforcement (with Staff Auth)
    const unlicensed = await postJson(
      target.url,
      '/api/reporter/submissions',
      {
        actorRole: 'Field Reporter',
        headlineBn: 'যাচাইবিহীন ছবি পরীক্ষার শিরোনাম',
        sourceCitation: 'https://banglarvoice24news.com/test',
        visualType: 'stock',
        mandatoryScreenLabelBn: 'প্রতীকী ছবি',
        licenseVerified: false,
        licenseProofUrl: '',
        taslCredit: 'Test | Author | Source | CC0',
      },
      staffHeaders,
    );
    assert.equal(unlicensed.status, 422, 'Expected 422 blocking unlicensed submission');

    const badTasl = await postJson(
      target.url,
      '/api/reporter/submissions',
      {
        actorRole: 'Field Reporter',
        headlineBn: 'অসম্পূর্ণ টিএএসএল পরীক্ষার শিরোনাম',
        sourceCitation: 'https://banglarvoice24news.com/test',
        visualType: 'archive',
        mandatoryScreenLabelBn: 'আর্কাইভ ফুটেজ',
        licenseVerified: true,
        licenseProofUrl: 'https://archive.org/test',
        taslCredit: 'OnlyTitle',
      },
      staffHeaders,
    );
    assert.equal(badTasl.status, 422, 'Expected 422 blocking incomplete TASL');

    const missingLabel = await postJson(
      target.url,
      '/api/reporter/submissions',
      {
        actorRole: 'Field Reporter',
        headlineBn: 'লেবেলবিহীন আর্কাইভ ছবি পরীক্ষা',
        sourceCitation: 'https://banglarvoice24news.com/test',
        visualType: 'archive',
        mandatoryScreenLabelBn: null,
        licenseVerified: true,
        licenseProofUrl: 'https://archive.org/test',
        taslCredit: 'Title | Author | Archive | PD',
      },
      staffHeaders,
    );
    assert.equal(missingLabel.status, 422, 'Expected 422 blocking non-exact footage without screen label');

    const deniedSwitch = await postJson(
      target.url,
      '/api/admin/kill-switches',
      {
        actorRole: 'Field Reporter',
        switchKey: 'emergency_broadcast_freeze',
        enabled: true,
      },
      staffHeaders,
    );
    assert.equal(deniedSwitch.status, 403, 'Expected 403 denying Field Reporter kill-switch control');

    const freezeOn = await postJson(
      target.url,
      '/api/admin/kill-switches',
      {
        actorRole: 'Editor-in-Chief',
        switchKey: 'emergency_broadcast_freeze',
        enabled: true,
      },
      staffHeaders,
    );
    assert.equal(freezeOn.status, 200);

    const blockedPipeline = await postJson(
      target.url,
      '/api/pipeline/produce',
      {
        actorRole: 'Broadcast Producer',
        topicQuery: 'Bangladesh port economy update',
      },
      staffHeaders,
    );
    assert.equal(blockedPipeline.status, 423, 'Expected 423 blocking pipeline when freeze active');

    const tvFrozenRes = await fetch(`${target.url}/api/tv/playout`, {
      headers: staffHeaders,
    });
    const tvFrozen = await tvFrozenRes.json();
    assert.ok(
      tvFrozen.items.every((item) => item.policyResult.allowed === false),
      'Expected all TV playout items blocked during Emergency Broadcast Freeze',
    );

    const freezeOff = await postJson(
      target.url,
      '/api/admin/kill-switches',
      {
        actorRole: 'Editor-in-Chief',
        switchKey: 'emergency_broadcast_freeze',
        enabled: false,
      },
      staffHeaders,
    );
    assert.equal(freezeOff.status, 200);
    console.log('[api:policy-rbac-killswitch] PASS');

    // 3. Public `/` ZERO-link / ZERO-control-room exposure check + Clean-room IP check
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    await page.goto(`${DEFAULT_BASE_URL}/`, { waitUntil: 'networkidle' });
    const publicAudit = await page.evaluate(() => {
      const links = [...document.querySelectorAll('a, button')].map((el) => ({
        text: (el.textContent || '').trim(),
        href: el.getAttribute('href') || '',
      }));
      const forbiddenRefs = links.filter(
        (l) =>
          /\/editorial-desk/i.test(l.href) ||
          /reporter app|studio app|admin app|tv playout|open studio|editorial desk/i.test(l.text),
      );
      return {
        bodyText: document.body.innerText,
        forbiddenRefs,
      };
    });
    assert.equal(
      publicAudit.forbiddenRefs.length,
      0,
      `Public root / must expose ZERO links/tabs to editorial control rooms: ${JSON.stringify(publicAudit.forbiddenRefs)}`,
    );
    assert.equal(
      IP_VIOLATION_REGEX.test(publicAudit.bodyText),
      false,
      'Clean-room IP leak detected on public /',
    );
    console.log('[public:/] ZERO editorial links/tabs · 0 IP leaks');

    // 4. Clean-Room & Policy UI Gate checks behind authenticated /editorial-desk
    for (const appKey of ['reader', 'reporter', 'studio', 'admin', 'tv']) {
      await openUnlockedEditorialDesk(page, target.url, appKey, target.staffToken);
      const visibleText = await page.evaluate(() => document.body.innerText);
      assert.equal(
        IP_VIOLATION_REGEX.test(visibleText),
        false,
        `Clean-room IP trademark/font leak detected in ${appKey}`,
      );
      console.log(`[clean-room:${appKey}] 0 proprietary IP leaks`);
    }

    await openUnlockedEditorialDesk(page, target.url, 'reporter', target.staffToken);
    await page.locator('#rep-tasl').fill('Incomplete');
    const badgeText = await page.getByTestId('reporter-policy-badge').innerText();
    assert.equal(badgeText.trim(), 'BLOCKED');
    await page.getByTestId('reporter-submit-btn').click();
    const alertText = await page.getByTestId('reporter-status-alert').innerText();
    assert.ok(alertText.includes('Policy Gate Blocked'), `Expected UI block alert, got: ${alertText}`);
    console.log('[ui:reporter-gate] PASS');

    await openUnlockedEditorialDesk(page, target.url, 'tv', target.staffToken);
    await page.waitForSelector('[data-testid="tv-queue-item-0"]');
    const queueCount = await page.locator('[data-testid^="tv-queue-item-"]').count();
    await page.getByTestId(`tv-queue-item-${queueCount - 1}`).click();
    const blockedOverlay = await page.getByTestId('tv-policy-blocked-overlay').innerText();
    assert.ok(blockedOverlay.includes('AIRING BLOCKED BY POLICY GATE'));
    console.log('[ui:tv-policy-block] PASS');

    console.log('ALL PUBLIC-SEPARATION, POLICY, LEGAL, RBAC & CLEAN-ROOM IP GATE TESTS PASSED');
  } finally {
    await browser.close();
    await target.cleanup();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
