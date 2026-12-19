import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const CHROME_PATH =
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
export const DEFAULT_BASE_URL = process.env.AUDIT_URL || 'http://127.0.0.1:3000';

/**
 * Ensures we have an editorial server + BVAI_STAFF_TOKEN without mutating
 * first-run `setup_required` passcode state on the primary dev server.
 */
export async function acquireEditorialAuditTarget(port = 3097) {
  const envToken = process.env.BVAI_STAFF_TOKEN?.trim();
  if (envToken) {
    return {
      url: DEFAULT_BASE_URL,
      staffToken: envToken,
      cleanup: async () => {},
    };
  }

  const auditToken = 'bvai-ci-ephemeral-audit-token-2026';
  const hasDist = fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'));
  const child = spawn('npx', ['tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: hasDist ? 'production' : 'development',
      BVAI_STAFF_TOKEN: auditToken,
    },
    stdio: 'ignore',
  });

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 20_000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // Wait for boot
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  if (!ready) {
    child.kill('SIGKILL');
    throw new Error(`Timed out waiting for ephemeral audit server on ${url}`);
  }

  return {
    url,
    staffToken: auditToken,
    cleanup: async () => {
      child.kill('SIGKILL');
    },
  };
}

/**
 * Unlocks /editorial-desk UI cleanly using the provided staffToken.
 */
export async function openUnlockedEditorialDesk(page, baseUrl, appKey, staffToken, extraQuery = '') {
  const query = extraQuery ? `&${extraQuery}` : '';
  await page.goto(`${baseUrl}/editorial-desk?app=${appKey}${query}`, {
    waitUntil: 'networkidle',
  });
  const tokenInput = page.getByTestId('editorial-token-input');
  if (await tokenInput.isVisible().catch(() => false)) {
    await tokenInput.fill(staffToken);
    await page.getByTestId('editorial-login-submit').click();
    await page.waitForSelector('nav[aria-label="Primary sections"], nav[aria-label="Mobile sections"]');
  }
}
