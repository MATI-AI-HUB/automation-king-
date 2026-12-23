import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_REPO_OWNER = 'MATI-AI-HUB';
const DEFAULT_REPO_NAME = 'automation-king-';

const DEFAULT_TARGETS = {
  repoOwner: DEFAULT_REPO_OWNER,
  repoName: DEFAULT_REPO_NAME,
  vercelUrl: 'https://banglar-voice-studio.vercel.app/',
  renderBaseUrl: 'https://banglar-voice-api.onrender.com',
  feedUrl: 'https://banglar-voice-api.onrender.com/api/public/feed.json?limit=20&offset=0',
  supabaseUrl: 'https://fqqdpngmftoddffvdukn.supabase.co/rest/v1/',
} as const;

const REFUSAL_HEADLINE_REGEX =
  /পাওয়া যায়নি|কোনো নিউজ|নিশ্চিত খবর নেই|তথ্য অনুপস্থিত|সংগ্রহে ব্যর্থতা|no news found|failed to fetch|not available/i;

const SLUG_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_CHECKS = 12;

type CacheEntry = {
  expiresAt: number;
  data: unknown;
};

const cache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60_000;

function getCached(key: string): unknown | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCached(key: string, data: unknown, ttlMs = CACHE_TTL_MS): void {
  if (cache.size > 180) {
    const firstKey = cache.keys().next().value;
    if (typeof firstKey === 'string') cache.delete(firstKey);
  }
  cache.set(key, { expiresAt: Date.now() + ttlMs, data });
}

function resolveRepo(query: Record<string, unknown>): { owner: string; repo: string; apiBase: string } | null {
  const rawOwner = typeof query.owner === 'string' && query.owner.trim() ? query.owner.trim() : DEFAULT_REPO_OWNER;
  const rawRepo = typeof query.repo === 'string' && query.repo.trim() ? query.repo.trim().replace(/\.git$/i, '') : DEFAULT_REPO_NAME;
  if (!SLUG_PATTERN.test(rawOwner) || !SLUG_PATTERN.test(rawRepo)) {
    return null;
  }
  if (rawOwner.includes('..') || rawRepo.includes('..')) {
    return null;
  }
  return {
    owner: rawOwner,
    repo: rawRepo,
    apiBase: `https://api.github.com/repos/${encodeURIComponent(rawOwner)}/${encodeURIComponent(rawRepo)}`,
  };
}

function isPrivateOrReservedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80') || lower.startsWith('ff')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

async function validatePublicHttpsUrl(raw: string): Promise<string | null> {
  if (!raw || typeof raw !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return null;
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) return null;
    return parsed.toString();
  }

  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    if (records.length === 0) return null;
    for (const record of records) {
      if (isPrivateOrReservedIp(record.address)) {
        return null;
      }
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function safeFetchPublic(
  url: string,
  options: { method?: 'GET' | 'HEAD'; headers?: Record<string, string>; timeoutMs?: number },
): Promise<globalThis.Response> {
  let currentUrl = url;
  const maxRedirects = 3;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const safeUrl = await validatePublicHttpsUrl(currentUrl);
    if (!safeUrl) {
      throw new Error('Blocked unsafe or non-public URL.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
    try {
      const response = await fetch(safeUrl, {
        method: options.method ?? 'GET',
        headers: options.headers,
        signal: controller.signal,
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || hop === maxRedirects) {
          return response;
        }
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects.');
}

async function readBodyCapped(response: globalThis.Response, maxBytes: number): Promise<{ text: string; bytes: number }> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    const slice = Buffer.from(text, 'utf8').subarray(0, maxBytes);
    return { text: slice.toString('utf8'), bytes: Buffer.byteLength(text, 'utf8') };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total <= maxBytes) {
        chunks.push(value);
      } else {
        const allowed = maxBytes - (total - value.byteLength);
        if (allowed > 0) chunks.push(value.subarray(0, allowed));
        await reader.cancel();
        break;
      }
    }
  }
  const combined = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return { text: combined.toString('utf8'), bytes: total };
}

function buildGithubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'BanglarVoiceReleaseStudio/1.1',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 10_000,
): Promise<{ status: number; ok: boolean; headers: Headers; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
      redirect: 'follow',
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      data,
    };
  } finally {
    clearTimeout(timer);
  }
}

type ProbeResult = {
  id: string;
  label: string;
  url: string;
  status: number | null;
  ok: boolean;
  latencyMs: number;
  state: 'healthy' | 'warning' | 'error';
  summary: string;
  headers: Record<string, string>;
  feedAudit?: {
    payloadBytes: number;
    hasCacheControl: boolean;
    hasSMaxAge: boolean;
    hasETag: boolean;
    itemCount: number | null;
    missingImageCount: number;
    missingPublishedAtCount: number;
    localhostLeakCount: number;
    refusalCount: number;
  };
};

function pickHeaders(headers: Headers): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const h of [
    'cache-control',
    'cdn-cache-control',
    'etag',
    'content-type',
    'x-vercel-cache',
    'server',
  ]) {
    const val = headers.get(h);
    if (val) picked[h] = val;
  }
  return picked;
}

function extractFeedArray(parsed: unknown): Record<string, unknown>[] | null {
  if (Array.isArray(parsed)) {
    return parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    for (const key of ['items', 'articles', 'data', 'news']) {
      if (Array.isArray(obj[key])) {
        return (obj[key] as unknown[]).filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'),
        );
      }
    }
  }
  return null;
}

async function runSingleProbe(
  id: string,
  label: string,
  rawUrl: string,
  timeoutMs: number,
  options?: { parseFeed?: boolean; supabaseMode?: boolean; healthMode?: boolean },
): Promise<ProbeResult> {
  const started = Date.now();
  try {
    const response = await safeFetchPublic(rawUrl, {
      method: 'GET',
      timeoutMs,
      headers: {
        'User-Agent': 'BanglarVoiceReleaseStudio/1.1',
        Accept: options?.parseFeed ? 'application/json' : '*/*',
      },
    });
    const latencyMs = Date.now() - started;
    const { text: rawText, bytes: payloadBytes } = await readBodyCapped(response, MAX_FEED_BYTES);
    const pickedHeaders = pickHeaders(response.headers);

    if (options?.supabaseMode) {
      const reachable = response.status === 200 || response.status === 401 || response.status === 404;
      return {
        id,
        label,
        url: rawUrl,
        status: response.status,
        ok: reachable,
        latencyMs,
        state: reachable ? 'healthy' : 'error',
        summary: reachable
          ? response.status === 401
            ? 'Awake and enforcing API key authentication (expected)'
            : `Reachable (HTTP ${response.status})`
          : `Unexpected HTTP ${response.status}`,
        headers: pickedHeaders,
      };
    }

    if (options?.healthMode) {
      const ct = (response.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) {
        return {
          id,
          label,
          url: rawUrl,
          status: response.status,
          ok: response.ok,
          latencyMs,
          state: 'warning',
          summary: `Returned ${ct || 'non-JSON'} instead of JSON health payload (check SPA fallback order)`,
          headers: pickedHeaders,
        };
      }
      try {
        const parsed = JSON.parse(rawText) as Record<string, unknown>;
        const cloudMirror =
          parsed.cloudMirror && typeof parsed.cloudMirror === 'object'
            ? (parsed.cloudMirror as Record<string, unknown>)
            : null;
        const recentErrCount =
          cloudMirror && typeof cloudMirror.recentErrorsCount === 'number'
            ? cloudMirror.recentErrorsCount
            : 0;
        const lastErr =
          cloudMirror && typeof cloudMirror.lastError === 'string' ? cloudMirror.lastError : '';
        if (recentErrCount > 0 && lastErr) {
          return {
            id,
            label,
            url: rawUrl,
            status: response.status,
            ok: response.ok,
            latencyMs,
            state: 'warning',
            summary: `Healthy API, but ${recentErrCount} DB mirror error(s): ${lastErr.slice(0, 140)}`,
            headers: pickedHeaders,
          };
        }
        return {
          id,
          label,
          url: rawUrl,
          status: response.status,
          ok: response.ok && Boolean(parsed.ok ?? true),
          latencyMs,
          state: response.ok ? 'healthy' : 'error',
          summary: `JSON health OK (${String(parsed.dbBackend || 'db')})`,
          headers: pickedHeaders,
        };
      } catch {
        return {
          id,
          label,
          url: rawUrl,
          status: response.status,
          ok: false,
          latencyMs,
          state: 'error',
          summary: 'Malformed JSON returned from health endpoint',
          headers: pickedHeaders,
        };
      }
    }

    if (options?.parseFeed) {
      const cacheControl = response.headers.get('cache-control') || '';
      const hasCacheControl = cacheControl.length > 0;
      const hasSMaxAge = /s-maxage\s*=\s*\d+/i.test(cacheControl);
      const hasETag = Boolean(response.headers.get('etag'));

      let itemCount: number | null = null;
      let missingImageCount = 0;
      let missingPublishedAtCount = 0;
      let localhostLeakCount = 0;
      let refusalCount = 0;

      if (response.ok && rawText) {
        try {
          const parsedFeed = JSON.parse(rawText) as Record<string, unknown>;
          const list = extractFeedArray(parsedFeed);
          if (list) {
            itemCount = list.length;
            for (const row of list) {
              const img = row.image_url ?? row.imageUrl ?? row.image ?? row.thumbnail;
              if (!img || typeof img !== 'string' || img.trim().length < 8) {
                missingImageCount += 1;
              }
              const pub = row.published_at ?? row.publishedAt ?? row.date_published ?? row.created_at;
              if (!pub || typeof pub !== 'string' || pub.trim().length < 6) {
                missingPublishedAtCount += 1;
              }
              if (JSON.stringify(row).includes('localhost:')) {
                localhostLeakCount += 1;
              }
              const titleText = typeof row.title === 'string' ? row.title : '';
              if (REFUSAL_HEADLINE_REGEX.test(titleText)) {
                refusalCount += 1;
              }
            }
          }
        } catch {
          itemCount = null;
        }
      }

      let state: 'healthy' | 'warning' | 'error' = response.ok ? 'healthy' : 'error';
      let summary = response.ok
        ? `Returned ${itemCount ?? 'unknown'} items (${(payloadBytes / 1024).toFixed(1)} KB)`
        : `HTTP ${response.status} from feed endpoint`;

      if (
        response.ok &&
        (!hasSMaxAge ||
          !hasETag ||
          missingImageCount > 0 ||
          missingPublishedAtCount > 0 ||
          localhostLeakCount > 0 ||
          refusalCount > 0)
      ) {
        state = 'warning';
        const issues: string[] = [];
        if (localhostLeakCount > 0) issues.push(`${localhostLeakCount} localhost URLs`);
        if (refusalCount > 0) issues.push(`${refusalCount} refusal/no-news headline(s)`);
        if (!hasSMaxAge) issues.push('missing s-maxage');
        if (!hasETag) issues.push('missing ETag');
        if (missingImageCount > 0) issues.push(`${missingImageCount} missing image`);
        if (missingPublishedAtCount > 0) issues.push(`${missingPublishedAtCount} missing timestamp`);
        summary = `${summary} — ${issues.join(', ')}`;
      }

      return {
        id,
        label,
        url: rawUrl,
        status: response.status,
        ok: response.ok,
        latencyMs,
        state,
        summary,
        headers: pickedHeaders,
        feedAudit: {
          payloadBytes,
          hasCacheControl,
          hasSMaxAge,
          hasETag,
          itemCount,
          missingImageCount,
          missingPublishedAtCount,
          localhostLeakCount,
          refusalCount,
        },
      };
    }

    const slow = latencyMs > 4000;
    return {
      id,
      label,
      url: rawUrl,
      status: response.status,
      ok: response.ok,
      latencyMs,
      state: !response.ok ? 'error' : slow ? 'warning' : 'healthy',
      summary: !response.ok
        ? `HTTP ${response.status}`
        : slow
          ? `Slow response (${latencyMs} ms — likely cold start)`
          : `Healthy (HTTP ${response.status})`,
      headers: pickedHeaders,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const isUnsafe = err instanceof Error && err.message.includes('unsafe');
    return {
      id,
      label,
      url: rawUrl,
      status: null,
      ok: false,
      latencyMs,
      state: 'error',
      summary: isUnsafe
        ? 'URL blocked: only public HTTPS endpoints are allowed'
        : isAbort
          ? `Timed out after ${timeoutMs / 1000}s (cold start, hung serialization, or dropped connection)`
          : 'Connection failed or socket closed early',
      headers: {},
    };
  }
}

async function checkImageHealth(imageUrl: string): Promise<{ ok: boolean; status: number | null; contentType: string | null }> {
  try {
    const headRes = await safeFetchPublic(imageUrl, {
      method: 'HEAD',
      timeoutMs: 4500,
      headers: { 'User-Agent': 'BanglarVoiceReleaseStudio/1.1' },
    });
    const ct = headRes.headers.get('content-type');
    if (headRes.ok && ct && ct.toLowerCase().startsWith('image/')) {
      return { ok: true, status: headRes.status, contentType: ct };
    }
    if (headRes.status === 405 || headRes.status === 403 || !ct) {
      const getRes = await safeFetchPublic(imageUrl, {
        method: 'GET',
        timeoutMs: 4500,
        headers: {
          'User-Agent': 'BanglarVoiceReleaseStudio/1.1',
          Range: 'bytes=0-1023',
        },
      });
      const getCt = getRes.headers.get('content-type');
      await getRes.body?.cancel();
      const ok = (getRes.ok || getRes.status === 206) && Boolean(getCt?.toLowerCase().startsWith('image/'));
      return { ok, status: getRes.status, contentType: getCt };
    }
    return { ok: false, status: headRes.status, contentType: ct };
  } catch {
    return { ok: false, status: null, contentType: null };
  }
}

function detectBareRenderUrls(content: string): Array<{ line: number; text: string }> {
  const hits: Array<{ line: number; text: string }> = [];
  const lines = content.split(/\r?\n/);
  const barePattern = /https?:\/\/(?:www\.)?onrender\.com(?:\/[^\s"'\)\]|,]*)?/gi;
  lines.forEach((lineText, idx) => {
    if (barePattern.test(lineText)) {
      hits.push({ line: idx + 1, text: lineText.trim() });
    }
    barePattern.lastIndex = 0;
  });
  return hits;
}

function stringField(row: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const val = row[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

app.get('/api/version', (_req: Request, res: Response) => {
  res.json({
    service: 'banglar-voice-release-studio',
    repository: `${DEFAULT_REPO_OWNER}/${DEFAULT_REPO_NAME}`,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/audit/repo', async (req: Request, res: Response) => {
  const target = resolveRepo(req.query as Record<string, unknown>);
  if (!target) return res.status(400).json({ error: 'Invalid repository owner or name.' });

  const cacheKey = `repo_meta_${target.owner}_${target.repo}`;
  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  try {
    const result = await fetchJsonWithTimeout(target.apiBase, buildGithubHeaders(), 10_000);
    if (!result.ok || !result.data || typeof result.data !== 'object') {
      const rateRemaining = result.headers.get('x-ratelimit-remaining');
      return res.status(result.status === 403 ? 429 : 502).json({
        error:
          result.status === 403 && rateRemaining === '0'
            ? 'GitHub API rate limit reached for this server. Wait for reset or configure GITHUB_TOKEN.'
            : 'Unable to load repository metadata from GitHub.',
        status: result.status,
      });
    }

    const r = result.data as Record<string, unknown>;
    const payload = {
      fullName: r.full_name,
      htmlUrl: r.html_url,
      defaultBranch: r.default_branch,
      private: r.private,
      description: r.description,
      pushedAt: r.pushed_at,
      updatedAt: r.updated_at,
      openIssuesCount: r.open_issues_count,
      sizeKb: r.size,
      stargazersCount: r.stargazers_count,
      rateLimitRemaining: result.headers.get('x-ratelimit-remaining'),
      fetchedAt: new Date().toISOString(),
    };
    setCached(cacheKey, payload);
    return res.json(payload);
  } catch {
    return res.status(502).json({ error: 'Network error while reaching GitHub API.' });
  }
});

app.get('/api/audit/runs', async (req: Request, res: Response) => {
  const target = resolveRepo(req.query as Record<string, unknown>);
  if (!target) return res.status(400).json({ error: 'Invalid repository owner or name.' });

  const cacheKey = `ci_runs_${target.owner}_${target.repo}`;
  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  try {
    const url = `${target.apiBase}/actions/runs?per_page=25`;
    const result = await fetchJsonWithTimeout(url, buildGithubHeaders(), 10_000);
    if (!result.ok || !result.data || typeof result.data !== 'object') {
      return res.status(result.status === 403 ? 429 : 502).json({
        error: 'Unable to load GitHub Actions workflow runs.',
      });
    }
    const obj = result.data as Record<string, unknown>;
    const rawRuns = Array.isArray(obj.workflow_runs) ? obj.workflow_runs : [];
    const runs = rawRuns.map((entry) => {
      const r = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      const headSha = typeof r.head_sha === 'string' ? r.head_sha : '';
      return {
        id: typeof r.id === 'number' ? r.id : 0,
        name: typeof r.name === 'string' ? r.name : 'Workflow',
        status: typeof r.status === 'string' ? r.status : 'unknown',
        conclusion: typeof r.conclusion === 'string' ? r.conclusion : null,
        headBranch: typeof r.head_branch === 'string' ? r.head_branch : '',
        headSha,
        shortSha: headSha.slice(0, 7),
        event: typeof r.event === 'string' ? r.event : '',
        createdAt: typeof r.created_at === 'string' ? r.created_at : '',
        updatedAt: typeof r.updated_at === 'string' ? r.updated_at : '',
        htmlUrl: typeof r.html_url === 'string' ? r.html_url : '',
      };
    });

    const payload = {
      runs,
      rateLimitRemaining: result.headers.get('x-ratelimit-remaining'),
      fetchedAt: new Date().toISOString(),
    };
    setCached(cacheKey, payload);
    return res.json(payload);
  } catch {
    return res.status(502).json({ error: 'Network error while fetching GitHub Actions runs.' });
  }
});

app.get('/api/audit/commits', async (req: Request, res: Response) => {
  const target = resolveRepo(req.query as Record<string, unknown>);
  if (!target) return res.status(400).json({ error: 'Invalid repository owner or name.' });

  const rawHours = Number(req.query.hours ?? 96);
  const hours = Number.isFinite(rawHours) ? Math.min(Math.max(Math.round(rawHours), 24), 168) : 96;
  const cacheKey = `commits_${target.owner}_${target.repo}_${hours}`;
  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  try {
    const sinceIso = new Date(Date.now() - hours * 3600_000).toISOString();
    const commitsUrl = `${target.apiBase}/commits?per_page=40&since=${encodeURIComponent(sinceIso)}`;
    const runsUrl = `${target.apiBase}/actions/runs?per_page=30`;

    const [result, runsResult] = await Promise.all([
      fetchJsonWithTimeout(commitsUrl, buildGithubHeaders(), 12_000),
      fetchJsonWithTimeout(runsUrl, buildGithubHeaders(), 10_000).catch(() => null),
    ]);

    if (!result.ok) {
      const rateRemaining = result.headers.get('x-ratelimit-remaining');
      return res.status(result.status === 403 ? 429 : 502).json({
        error:
          result.status === 403 && rateRemaining === '0'
            ? 'GitHub API rate limit reached. Try again later or add GITHUB_TOKEN in Secrets.'
            : 'Failed to fetch commits from GitHub.',
        status: result.status,
      });
    }

    const runsBySha = new Map<string, Record<string, unknown>>();
    if (runsResult?.ok && runsResult.data && typeof runsResult.data === 'object') {
      const rData = runsResult.data as Record<string, unknown>;
      const list = Array.isArray(rData.workflow_runs) ? rData.workflow_runs : [];
      for (const entry of list) {
        if (entry && typeof entry === 'object') {
          const r = entry as Record<string, unknown>;
          const sha = typeof r.head_sha === 'string' ? r.head_sha : '';
          if (sha && !runsBySha.has(sha)) {
            runsBySha.set(sha, {
              id: typeof r.id === 'number' ? r.id : 0,
              name: typeof r.name === 'string' ? r.name : 'Workflow',
              status: typeof r.status === 'string' ? r.status : 'unknown',
              conclusion: typeof r.conclusion === 'string' ? r.conclusion : null,
              headBranch: typeof r.head_branch === 'string' ? r.head_branch : '',
              headSha: sha,
              shortSha: sha.slice(0, 7),
              event: typeof r.event === 'string' ? r.event : '',
              createdAt: typeof r.created_at === 'string' ? r.created_at : '',
              updatedAt: typeof r.updated_at === 'string' ? r.updated_at : '',
              htmlUrl: typeof r.html_url === 'string' ? r.html_url : '',
            });
          }
        }
      }
    }

    const list = Array.isArray(result.data) ? result.data : [];
    const commits = list.map((item) => {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const commit = (obj.commit && typeof obj.commit === 'object' ? obj.commit : {}) as Record<string, unknown>;
      const authorObj = (commit.author && typeof commit.author === 'object' ? commit.author : {}) as Record<string, unknown>;
      const ghAuthor = (obj.author && typeof obj.author === 'object' ? obj.author : {}) as Record<string, unknown>;
      const message = typeof commit.message === 'string' ? commit.message : '';
      const sha = typeof obj.sha === 'string' ? obj.sha : '';
      return {
        sha,
        shortSha: sha.slice(0, 7),
        title: message.split(/\r?\n/)[0] || '(No commit message)',
        fullMessage: message,
        authorName: typeof authorObj.name === 'string' ? authorObj.name : 'Unknown',
        authorLogin: typeof ghAuthor.login === 'string' ? ghAuthor.login : null,
        dateIso: typeof authorObj.date === 'string' ? authorObj.date : '',
        htmlUrl: typeof obj.html_url === 'string' ? obj.html_url : '',
        parentsCount: Array.isArray(obj.parents) ? obj.parents.length : 1,
        ciRun: runsBySha.get(sha) ?? null,
      };
    });

    const payload = {
      hours,
      sinceIso,
      count: commits.length,
      commits,
      rateLimitRemaining: result.headers.get('x-ratelimit-remaining'),
      fetchedAt: new Date().toISOString(),
    };
    setCached(cacheKey, payload);
    return res.json(payload);
  } catch {
    return res.status(502).json({ error: 'Network error while fetching commits from GitHub.' });
  }
});

app.get('/api/audit/commit/:sha', async (req: Request, res: Response) => {
  const target = resolveRepo(req.query as Record<string, unknown>);
  if (!target) return res.status(400).json({ error: 'Invalid repository owner or name.' });

  const sha = String(req.params.sha || '').trim().toLowerCase();
  if (!/^[a-f0-9]{7,40}$/.test(sha)) {
    return res.status(400).json({ error: 'Invalid commit SHA format.' });
  }

  const cacheKey = `commit_detail_${target.owner}_${target.repo}_${sha}`;
  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  try {
    const url = `${target.apiBase}/commits/${sha}`;
    const result = await fetchJsonWithTimeout(url, buildGithubHeaders(), 12_000);
    if (!result.ok || !result.data || typeof result.data !== 'object') {
      return res.status(result.status === 403 ? 429 : 502).json({
        error: 'Unable to load commit details from GitHub.',
      });
    }

    const data = result.data as Record<string, unknown>;
    const stats = (data.stats && typeof data.stats === 'object' ? data.stats : {}) as Record<string, unknown>;
    const rawFiles = Array.isArray(data.files) ? data.files : [];
    const files = rawFiles.slice(0, 60).map((file) => {
      const f = (file && typeof file === 'object' ? file : {}) as Record<string, unknown>;
      return {
        filename: typeof f.filename === 'string' ? f.filename : '',
        status: typeof f.status === 'string' ? f.status : 'modified',
        additions: typeof f.additions === 'number' ? f.additions : 0,
        deletions: typeof f.deletions === 'number' ? f.deletions : 0,
        changes: typeof f.changes === 'number' ? f.changes : 0,
      };
    });

    const payload = {
      sha,
      stats: {
        total: typeof stats.total === 'number' ? stats.total : 0,
        additions: typeof stats.additions === 'number' ? stats.additions : 0,
        deletions: typeof stats.deletions === 'number' ? stats.deletions : 0,
      },
      removedCount: files.filter((f) => f.status === 'removed').length,
      files,
      totalFiles: rawFiles.length,
    };
    setCached(cacheKey, payload, 300_000);
    return res.json(payload);
  } catch {
    return res.status(502).json({ error: 'Network error while reading commit diff.' });
  }
});

app.get('/api/audit/workflows', async (req: Request, res: Response) => {
  const target = resolveRepo(req.query as Record<string, unknown>);
  if (!target) return res.status(400).json({ error: 'Invalid repository owner or name.' });

  const cacheKey = `workflows_audit_${target.owner}_${target.repo}`;
  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  try {
    const dirResult = await fetchJsonWithTimeout(
      `${target.apiBase}/contents/.github/workflows`,
      buildGithubHeaders(),
      10_000,
    );

    if (dirResult.status === 404) {
      const emptyPayload = { workflows: [], keepalive: null, fetchedAt: new Date().toISOString() };
      setCached(cacheKey, emptyPayload);
      return res.json(emptyPayload);
    }

    if (!dirResult.ok || !Array.isArray(dirResult.data)) {
      return res.status(dirResult.status === 403 ? 429 : 502).json({
        error: 'Unable to inspect .github/workflows on GitHub.',
      });
    }

    const workflows = dirResult.data.map((entry) => {
      const e = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      return {
        name: typeof e.name === 'string' ? e.name : '',
        path: typeof e.path === 'string' ? e.path : '',
        size: typeof e.size === 'number' ? e.size : 0,
        htmlUrl: typeof e.html_url === 'string' ? e.html_url : '',
      };
    });

    let keepalive: {
      name: string;
      path: string;
      content: string;
      bareRenderHits: Array<{ line: number; text: string }>;
    } | null = null;

    const candidate = workflows.find((w) => /keepalive/i.test(w.name));
    if (candidate) {
      const fileRes = await fetchJsonWithTimeout(
        `${target.apiBase}/contents/${encodeURIComponent(candidate.path).replace(/%2F/g, '/')}`,
        buildGithubHeaders(),
        10_000,
      );
      if (fileRes.ok && fileRes.data && typeof fileRes.data === 'object') {
        const fileObj = fileRes.data as Record<string, unknown>;
        if (typeof fileObj.content === 'string') {
          const decoded = Buffer.from(fileObj.content.replace(/\s+/g, ''), 'base64').toString('utf8');
          keepalive = {
            name: candidate.name,
            path: candidate.path,
            content: decoded.slice(0, 12_000),
            bareRenderHits: detectBareRenderUrls(decoded),
          };
        }
      }
    }

    const payload = {
      workflows,
      keepalive,
      fetchedAt: new Date().toISOString(),
    };
    setCached(cacheKey, payload);
    return res.json(payload);
  } catch {
    return res.status(502).json({ error: 'Network error while reading workflow files.' });
  }
});

app.get('/api/audit/tree', async (req: Request, res: Response) => {
  const target = resolveRepo(req.query as Record<string, unknown>);
  if (!target) return res.status(400).json({ error: 'Invalid repository owner or name.' });

  const cacheKey = `repo_root_tree_${target.owner}_${target.repo}`;
  const cached = getCached(cacheKey);
  if (cached) return res.json(cached);

  try {
    const result = await fetchJsonWithTimeout(`${target.apiBase}/contents`, buildGithubHeaders(), 10_000);
    if (!result.ok || !Array.isArray(result.data)) {
      return res.status(result.status === 403 ? 429 : 502).json({
        error: 'Unable to load top-level repository structure.',
      });
    }

    const entries = result.data.map((item) => {
      const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        name: typeof row.name === 'string' ? row.name : '',
        type: typeof row.type === 'string' ? row.type : 'file',
        size: typeof row.size === 'number' ? row.size : 0,
        htmlUrl: typeof row.html_url === 'string' ? row.html_url : '',
      };
    });

    const payload = { entries, fetchedAt: new Date().toISOString() };
    setCached(cacheKey, payload);
    return res.json(payload);
  } catch {
    return res.status(502).json({ error: 'Network error while loading repository structure.' });
  }
});

app.post('/api/probe/run', async (req: Request, res: Response) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const vercelUrl =
    typeof body.vercelUrl === 'string' && body.vercelUrl.trim() ? body.vercelUrl.trim() : DEFAULT_TARGETS.vercelUrl;
  const renderBase =
    typeof body.renderBaseUrl === 'string' && body.renderBaseUrl.trim()
      ? body.renderBaseUrl.trim().replace(/\/+$/, '')
      : DEFAULT_TARGETS.renderBaseUrl;
  const renderHealthUrl = `${renderBase}/api/health`;
  const feedUrl =
    typeof body.feedUrl === 'string' && body.feedUrl.trim() ? body.feedUrl.trim() : DEFAULT_TARGETS.feedUrl;
  const supabaseBase =
    typeof body.supabaseUrl === 'string' && body.supabaseUrl.trim()
      ? body.supabaseUrl.trim().replace(/\/+$/, '')
      : 'https://fqqdpngmftoddffvdukn.supabase.co';
  const supabaseRestUrl = supabaseBase.endsWith('/rest/v1') ? `${supabaseBase}/` : `${supabaseBase}/rest/v1/`;

  const results = await Promise.all([
    runSingleProbe('vercel_edge', 'Vercel Frontend Edge', vercelUrl, 10_000),
    runSingleProbe('render_health', 'Render Backend Health (/api/health)', renderHealthUrl, 12_000, {
      healthMode: true,
    }),
    runSingleProbe('render_feed', 'Public Feed Endpoint', feedUrl, 12_000, {
      parseFeed: true,
    }),
    runSingleProbe('supabase_rest', 'Supabase REST Gateway', supabaseRestUrl, 10_000, {
      supabaseMode: true,
    }),
  ]);

  res.json({
    checkedAt: new Date().toISOString(),
    results,
  });
});

app.post('/api/feed/inspect', async (req: Request, res: Response) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const targetUrl =
    typeof body.feedUrl === 'string' && body.feedUrl.trim() ? body.feedUrl.trim() : DEFAULT_TARGETS.feedUrl;

  const started = Date.now();
  try {
    const response = await safeFetchPublic(targetUrl, {
      method: 'GET',
      timeoutMs: 14_000,
      headers: {
        'User-Agent': 'BanglarVoiceReleaseStudio/1.1',
        Accept: 'application/json',
      },
    });
    const latencyMs = Date.now() - started;
    const { text, bytes: payloadBytes } = await readBodyCapped(response, MAX_FEED_BYTES);
    const headers = pickHeaders(response.headers);
    const cacheControl = response.headers.get('cache-control') || '';
    const cacheOk = /s-maxage\s*=\s*\d+/i.test(cacheControl);
    const hasETag = Boolean(response.headers.get('etag'));

    if (!response.ok) {
      return res.status(200).json({
        checkedAt: new Date().toISOString(),
        url: targetUrl,
        status: response.status,
        ok: false,
        latencyMs,
        payloadBytes,
        headers,
        cacheOk,
        hasETag,
        summary: {
          totalItems: 0,
          healthyItems: 0,
          missingImageCount: 0,
          brokenImageCount: 0,
          base64ImageCount: 0,
          missingTimestampCount: 0,
          shortTitleCount: 0,
          checkedImageCount: 0,
          localhostLeakCount: 0,
          refusalCount: 0,
          hasVideoMetadataCount: 0,
        },
        items: [],
        error: `Feed returned HTTP ${response.status}.`,
      });
    }

    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      return res.status(200).json({
        checkedAt: new Date().toISOString(),
        url: targetUrl,
        status: response.status,
        ok: false,
        latencyMs,
        payloadBytes,
        headers,
        cacheOk,
        hasETag,
        summary: {
          totalItems: 0,
          healthyItems: 0,
          missingImageCount: 0,
          brokenImageCount: 0,
          base64ImageCount: 0,
          missingTimestampCount: 0,
          shortTitleCount: 0,
          checkedImageCount: 0,
          localhostLeakCount: 0,
          refusalCount: 0,
          hasVideoMetadataCount: 0,
        },
        items: [],
        error: 'Feed response was not valid JSON (possible truncated or Broken pipe payload).',
      });
    }

    const rows = (extractFeedArray(parsed) || []).slice(0, 30);
    const feedOrigin = (() => {
      try {
        return new URL(targetUrl).origin;
      } catch {
        return '';
      }
    })();

    const resolveImg = (raw: string | null): string | null => {
      if (!raw) return null;
      if (raw.startsWith('https://')) return raw;
      if (raw.startsWith('/') && feedOrigin) return `${feedOrigin}${raw}`;
      return null;
    };

    const uniqueHttpImages: string[] = [];
    for (const row of rows) {
      const rawImg = stringField(row, ['image_url', 'imageUrl', 'image', 'thumbnail', 'cover_image']);
      const img = resolveImg(rawImg);
      if (img && !uniqueHttpImages.includes(img)) {
        uniqueHttpImages.push(img);
        if (uniqueHttpImages.length >= MAX_IMAGE_CHECKS) break;
      }
    }

    const imageResults = new Map<string, { ok: boolean; status: number | null; contentType: string | null }>();
    await Promise.all(
      uniqueHttpImages.map(async (imgUrl) => {
        const resCheck = await checkImageHealth(imgUrl);
        imageResults.set(imgUrl, resCheck);
      }),
    );

    let missingImageCount = 0;
    let brokenImageCount = 0;
    let base64ImageCount = 0;
    let missingTimestampCount = 0;
    let shortTitleCount = 0;
    let localhostLeakCount = 0;
    let refusalCount = 0;
    let hasVideoMetadataCount = 0;
    let healthyItems = 0;

    const items = rows.map((row, idx) => {
      const id = stringField(row, ['id', 'slug', 'uuid']) || `item-${idx + 1}`;
      const title = stringField(row, ['title', 'headline', 'name']) || '';
      const summary = stringField(row, ['summary', 'excerpt', 'description']) || '';
      const category = stringField(row, ['category', 'section', 'topic']) || 'General';
      const author = stringField(row, ['author', 'byline']) || 'Newsroom';
      const sourceType = stringField(row, ['source_type', 'sourceType', 'source']) || 'auto_ai';
      const rawArticleUrl = stringField(row, ['url', 'link', 'canonical_url']);
      const articleUrl = rawArticleUrl && rawArticleUrl.startsWith('https://') ? rawArticleUrl : null;
      const rawImg = stringField(row, ['image_url', 'imageUrl', 'image', 'thumbnail', 'cover_image']);
      const publishedAt = stringField(row, ['published_at', 'publishedAt', 'date_published', 'pubDate', 'created_at']);
      const videoStatus = stringField(row, ['video_status', 'videoStatus']);
      const youtubeVideoId = stringField(row, ['youtube_video_id', 'youtubeVideoId']);

      if (videoStatus || youtubeVideoId) {
        hasVideoMetadataCount += 1;
      }

      const issues: string[] = [];

      const hasLocalhostLeak = JSON.stringify(row).includes('localhost:');
      if (hasLocalhostLeak) {
        localhostLeakCount += 1;
        issues.push('localhost_url_leak');
      }

      const isRefusalHeadline = REFUSAL_HEADLINE_REGEX.test(title);
      if (isRefusalHeadline) {
        refusalCount += 1;
        issues.push('refusal_headline');
      }

      if (title.length < 25) {
        shortTitleCount += 1;
        issues.push('short_title');
      }

      let imageState: 'ok' | 'missing' | 'base64' | 'broken' | 'unchecked' = 'missing';
      let imageStatus: number | null = null;
      let imageContentType: string | null = null;
      let safeImageUrl: string | null = null;

      if (!rawImg || rawImg.length < 8) {
        missingImageCount += 1;
        issues.push('missing_image');
      } else if (rawImg.startsWith('data:image/')) {
        imageState = 'base64';
        base64ImageCount += 1;
        issues.push('base64_image');
      } else {
        const resolved = resolveImg(rawImg);
        if (!resolved) {
          imageState = 'broken';
          brokenImageCount += 1;
          issues.push('broken_image');
        } else {
          if (rawImg.startsWith('/')) {
            issues.push('relative_image_path');
          }
          safeImageUrl = resolved;
          const checked = imageResults.get(resolved);
          if (checked) {
            imageStatus = checked.status;
            imageContentType = checked.contentType;
            if (checked.ok) {
              imageState = 'ok';
            } else {
              imageState = 'broken';
              brokenImageCount += 1;
              issues.push('broken_image');
            }
          } else {
            imageState = 'unchecked';
          }
        }
      }

      let timestampState: 'ok' | 'missing' | 'invalid' = 'missing';
      if (!publishedAt) {
        missingTimestampCount += 1;
        issues.push('missing_timestamp');
      } else {
        const parsedDate = new Date(publishedAt);
        if (Number.isNaN(parsedDate.getTime())) {
          timestampState = 'invalid';
          missingTimestampCount += 1;
          issues.push('invalid_timestamp');
        } else {
          timestampState = 'ok';
        }
      }

      if (issues.length === 0) {
        healthyItems += 1;
      }

      return {
        index: idx + 1,
        id,
        title,
        summary,
        category,
        author,
        sourceType,
        articleUrl,
        imageUrl: safeImageUrl,
        imageState,
        imageStatus,
        imageContentType,
        publishedAt,
        timestampState,
        videoStatus,
        youtubeVideoId,
        hasLocalhostLeak,
        isRefusalHeadline,
        issues,
      };
    });

    return res.json({
      checkedAt: new Date().toISOString(),
      url: targetUrl,
      status: response.status,
      ok: true,
      latencyMs,
      payloadBytes,
      headers,
      cacheOk,
      hasETag,
      summary: {
        totalItems: items.length,
        healthyItems,
        missingImageCount,
        brokenImageCount,
        base64ImageCount,
        missingTimestampCount,
        shortTitleCount,
        checkedImageCount: uniqueHttpImages.length,
        localhostLeakCount,
        refusalCount,
        hasVideoMetadataCount,
      },
      items,
    });
  } catch (err) {
    const latencyMs = Date.now() - started;
    const isUnsafe = err instanceof Error && err.message.includes('unsafe');
    return res.status(200).json({
      checkedAt: new Date().toISOString(),
      url: targetUrl,
      status: null,
      ok: false,
      latencyMs,
      payloadBytes: 0,
      headers: {},
      cacheOk: false,
      hasETag: false,
      summary: {
        totalItems: 0,
        healthyItems: 0,
        missingImageCount: 0,
        brokenImageCount: 0,
        base64ImageCount: 0,
        missingTimestampCount: 0,
        shortTitleCount: 0,
        checkedImageCount: 0,
        localhostLeakCount: 0,
        refusalCount: 0,
        hasVideoMetadataCount: 0,
      },
      items: [],
      error: isUnsafe
        ? 'Feed URL blocked: only public HTTPS endpoints are allowed.'
        : 'Feed inspection timed out or connection closed early.',
    });
  }
});

const REMEDIATE_OWNER = 'MATI-AI-HUB';
const REMEDIATE_REPO = 'automation-king-';
const REMEDIATE_API_BASE = `https://api.github.com/repos/${REMEDIATE_OWNER}/${REMEDIATE_REPO}`;

const RESTORED_KEEPALIVE_YAML = `name: Autopilot Keep-Alive

on:
  schedule:
    - cron: "*/10 * * * *"
  workflow_dispatch:

concurrency:
  group: autopilot-keepalive
  cancel-in-progress: false

jobs:
  ping-backend:
    runs-on: ubuntu-latest
    timeout-minutes: 3
    steps:
      - name: Wake Render backend API health endpoint
        run: |
          curl -fsSL \\
            --max-time 30 \\
            --retry 2 \\
            --retry-delay 5 \\
            "https://banglar-voice-api.onrender.com/api/health" | head -c 400
`;

const ARTICLES_MIRROR_MIGRATION_SQL = `-- Non-destructive schema alignment for public.articles cloud mirror (resolves PGRST204)
-- Preserves existing title_bn/content_bn columns while adding mirror columns used by server/memory.ts.
ALTER TABLE public.articles
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'banglarvoice-main',
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS headline_bn text,
  ADD COLUMN IF NOT EXISTS deck_bn text,
  ADD COLUMN IF NOT EXISTS body_paragraphs_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS image_alt text,
  ADD COLUMN IF NOT EXISTS caption_bn text,
  ADD COLUMN IF NOT EXISTS photo_credit text,
  ADD COLUMN IF NOT EXISTS aspect_ratio text NOT NULL DEFAULT '16:9',
  ADD COLUMN IF NOT EXISTS image_width integer NOT NULL DEFAULT 1280,
  ADD COLUMN IF NOT EXISTS image_height integer NOT NULL DEFAULT 720,
  ADD COLUMN IF NOT EXISTS published_label text,
  ADD COLUMN IF NOT EXISTS read_minutes text,
  ADD COLUMN IF NOT EXISTS audio_duration_sec integer NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS audio_duration_label text,
  ADD COLUMN IF NOT EXISTS anchor_script_bn text,
  ADD COLUMN IF NOT EXISTS source_name text,
  ADD COLUMN IF NOT EXISTS source_url text,
  ADD COLUMN IF NOT EXISTS is_breaking boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS audio_url text,
  ADD COLUMN IF NOT EXISTS screen_label_bn text,
  ADD COLUMN IF NOT EXISTS created_at_utc bigint;

UPDATE public.articles
SET headline_bn = title_bn
WHERE headline_bn IS NULL AND title_bn IS NOT NULL;
`;

type PatchFilePlan = {
  path: string;
  action: 'update' | 'create';
  summary: string;
  changes: string[];
  originalSha: string | null;
  newContent: string;
  changed: boolean;
};

async function ghApiRequest(
  endpoint: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' = 'GET',
  body?: unknown,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const token = process.env.GITHUB_TOKEN?.trim();
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'BanglarVoiceReleaseStudio/1.2',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${REMEDIATE_API_BASE}${endpoint}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    return { ok: response.ok, status: response.status, data: parsed };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRepoFileUtf8(
  filePath: string,
  branch = 'main',
): Promise<{ exists: boolean; sha: string | null; content: string }> {
  const encoded = encodeURIComponent(filePath).replace(/%2F/g, '/');
  const res = await ghApiRequest(`/contents/${encoded}?ref=${encodeURIComponent(branch)}`);
  if (res.status === 404) {
    return { exists: false, sha: null, content: '' };
  }
  if (!res.ok || !res.data || typeof res.data.content !== 'string') {
    throw new Error(`Failed to fetch ${filePath} (HTTP ${res.status})`);
  }
  const sha = typeof res.data.sha === 'string' ? res.data.sha : null;
  const content = Buffer.from(res.data.content.replace(/\s+/g, ''), 'base64').toString('utf8');
  return { exists: true, sha, content };
}

async function buildRemediationPlans(): Promise<{ branch: string; baseCommitSha: string; baseTreeSha: string; plans: PatchFilePlan[] }> {
  const repoRes = await ghApiRequest('');
  const branch =
    repoRes.ok && typeof repoRes.data?.default_branch === 'string' ? repoRes.data.default_branch : 'main';

  const refRes = await ghApiRequest(`/git/ref/heads/${encodeURIComponent(branch)}`);
  const obj = refRes.data?.object as Record<string, unknown> | undefined;
  const baseCommitSha = typeof obj?.sha === 'string' ? obj.sha : '';
  if (!refRes.ok || !baseCommitSha) {
    throw new Error(`Could not resolve HEAD commit on ${branch}.`);
  }

  const commitRes = await ghApiRequest(`/git/commits/${baseCommitSha}`);
  const treeObj = commitRes.data?.tree as Record<string, unknown> | undefined;
  const baseTreeSha = typeof treeObj?.sha === 'string' ? treeObj.sha : '';
  if (!commitRes.ok || !baseTreeSha) {
    throw new Error(`Could not resolve base tree on ${branch}.`);
  }

  const [idxFile, appFile, srvFile, pipeFile, qcFile, memFile, keepFile, sqlMigFile] = await Promise.all([
    fetchRepoFileUtf8('apps/banglar-voice-studio/index.html', branch),
    fetchRepoFileUtf8('apps/banglar-voice-studio/src/App.tsx', branch),
    fetchRepoFileUtf8('apps/banglar-voice-studio/server.ts', branch),
    fetchRepoFileUtf8('apps/banglar-voice-studio/server/pipeline.ts', branch),
    fetchRepoFileUtf8('apps/banglar-voice-studio/server/qcGate.ts', branch),
    fetchRepoFileUtf8('apps/banglar-voice-studio/server/memory.ts', branch),
    fetchRepoFileUtf8('.github/workflows/autopilot-keepalive.yml', branch),
    fetchRepoFileUtf8('supabase/migrations/20261223000000_fix_articles_mirror_columns.sql', branch),
  ]);

  const plans: PatchFilePlan[] = [];

  // 1. index.html — replace localhost:10000 and "for localhost."
  {
    let next = idxFile.content;
    const changes: string[] = [];
    if (next.includes('http://localhost:10000')) {
      next = next.replaceAll('http://localhost:10000', 'https://banglar-voice-studio.vercel.app');
      changes.push('Replaced http://localhost:10000 with https://banglar-voice-studio.vercel.app in JSON-LD');
    }
    if (next.includes('for localhost.')) {
      next = next.replaceAll('for localhost.', 'for Banglar Voice.');
      changes.push('Replaced "for localhost." in meta descriptions');
    }
    plans.push({
      path: 'apps/banglar-voice-studio/index.html',
      action: 'update',
      summary: 'Replace localhost URLs and metadata with production Vercel domain',
      changes,
      originalSha: idxFile.sha,
      newContent: next,
      changed: next !== idxFile.content,
    });
  }

  // 2. src/App.tsx — fix broken syntax on feed mapping line (fixes APK CI TypeScript typecheck failure)
  {
    let next = appFile.content;
    const changes: string[] = [];
    const lines = next.split(/\r?\n/);
    const fixedLines = lines.map((line) => {
      if (
        line.includes('...it, headline:') &&
        (line.includes('sample_dhaka.jpg,') || line.includes('https://onrender.com,'))
      ) {
        changes.push('Fixed unclosed string literal and duplicate keys breaking TypeScript typecheck');
        return "              ...it,\n              headline: it.headline || it.title || it.headline_bn || 'বাংলার ভয়েস সংবাদ',\n              deck: it.deck || it.summary || it.content_text || '',";
      }
      if (/imageUrl:\s*it\.imageUrl\s*\|\|\s*it\.image\s*\|\|\s*'',/.test(line)) {
        changes.push('Resolved relative /api/media/ image URLs to https://banglar-voice-api.onrender.com');
        return "              imageUrl: (() => { const raw = String(it.imageUrl || it.image || it.banner_image || ''); if (raw.startsWith('https://')) return raw; if (raw.startsWith('/')) return `https://banglar-voice-api.onrender.com${raw}`; return 'https://banglar-voice-api.onrender.com/api/media/sample_dhaka.jpg'; })(),";
      }
      return line;
    });
    next = fixedLines.join('\n');
    plans.push({
      path: 'apps/banglar-voice-studio/src/App.tsx',
      action: 'update',
      summary: 'Fix broken syntax line so APK CI TypeScript typecheck passes and resolve media URLs',
      changes,
      originalSha: appFile.sha,
      newContent: next,
      changed: next !== appFile.content,
    });
  }

  // 3. server.ts — production origin fallback, absolute feed images, /health JSON alias, 14m day / 60m night BST schedule
  {
    let next = srvFile.content;
    const changes: string[] = [];
    if (next.includes(": 'http://localhost:10000'")) {
      next = next.replaceAll(": 'http://localhost:10000'", ": 'https://banglar-voice-studio.vercel.app'");
      changes.push('Replaced localhost:10000 fallback origin with https://banglar-voice-studio.vercel.app');
    }
    if (next.includes("url: 'http://localhost:10000'")) {
      next = next.replaceAll("url: 'http://localhost:10000'", "url: 'https://banglar-voice-studio.vercel.app'");
      changes.push('Updated default org URL to https://banglar-voice-studio.vercel.app');
    }
    if (next.includes('http://localhost:10000/economy/remittance-2026')) {
      next = next.replaceAll('http://localhost:10000/economy/remittance-2026', 'https://banglar-voice-studio.vercel.app/economy/remittance-2026');
      next = next.replaceAll('http://localhost:10000/tech/semiconductor-lab', 'https://banglar-voice-studio.vercel.app/tech/semiconductor-lab');
      changes.push('Updated sample citation URLs to production Vercel domain');
    }
    if (next.includes('image: a.imageUrl,')) {
      next = next.replace(
        'image: a.imageUrl,',
        "image: a.imageUrl && a.imageUrl.startsWith('/') ? `https://banglar-voice-api.onrender.com${a.imageUrl}` : a.imageUrl,",
      );
      changes.push('Serialized absolute Render media URLs inside /api/public/feed.json');
    }
    if (!next.includes("app.get('/health'") && next.includes("app.get('*', (req, res) => {")) {
      next = next.replace(
        "app.get('*', (req, res) => {",
        "app.get('/health', (_req, res) => {\n      res.json({ ok: true, service: 'banglar-voice-production-server', endpoint: '/api/health' });\n    });\n    app.get('*', (req, res) => {",
      );
      changes.push('Added JSON /health route alias before SPA catch-all');
    }
    if (next.includes('if (bdtHour < 6) continue;')) {
      next = next.replace(
        'if (bdtHour < 6) continue;',
        'const requiredIntervalMs = bdtHour < 6 ? 60 * 60 * 1000 : 14 * 60 * 1000;',
      );
      next = next.replace(
        'const isArticleDue =\n        status.lastArticleRunUtc === 0 || now - status.lastArticleRunUtc >= 14 * 60 * 1000;',
        'const isArticleDue =\n        status.lastArticleRunUtc === 0 || now - status.lastArticleRunUtc >= requiredIntervalMs;',
      );
      next = next.replace(
        "const isPeakSlot = Boolean(matchedSlot && status.lastVideoSlotBdt !== bdtSlotKey);",
        "const isPeakSlot = Boolean(bdtHour >= 6 && matchedSlot && status.lastVideoSlotBdt !== bdtSlotKey);",
      );
      changes.push('Enabled exact BST schedule: 14m (06:00-24:00) and 60m (24:00-06:00) with peak video only in daytime');
    }
    plans.push({
      path: 'apps/banglar-voice-studio/server.ts',
      action: 'update',
      summary: 'Remove localhost:10000 fallbacks, add /health JSON alias, absolute images, and 14m/60m BST schedule',
      changes,
      originalSha: srvFile.sha,
      newContent: next,
      changed: next !== srvFile.content,
    });
  }

  // 4. server/pipeline.ts — revert 75b1b03 bypass, block AI refusal headlines, fix localhost sourceUrl
  {
    let next = pipeFile.content;
    const changes: string[] = [];
    if (next.includes('http://localhost:10000')) {
      next = next.replaceAll('http://localhost:10000', 'https://banglar-voice-studio.vercel.app');
      changes.push('Replaced all localhost:10000 fallback URLs (sourceUrl, canonicalOrigin, externalRef) with production Vercel URL');
    }
    const bypassSnippet =
      "  strictContract.pipeline_meta.verification_status = 'VERIFIED';\n  const isVerifiedForAutoPublish = true;";
    if (next.includes(bypassSnippet)) {
      next = next.replace(
        bypassSnippet,
        "  const isRefusalOutput = /পাওয়া যায়নি|কোনো নিউজ|নিশ্চিত খবর নেই|তথ্য অনুপস্থিত|সংগ্রহে ব্যর্থতা|no news found|failed to fetch/i.test(`${editorial.headline_bn} ${editorial.rewritten_body_bn ?? ''}`);\n  if (isRefusalOutput) {\n    strictContract.pipeline_meta.verification_status = 'FLAGGED_FOR_HUMAN_REVIEW';\n    pipelineNotes.push('Refusal/empty-fetch filter blocked non-news output.');\n    holdReasons.push('refusal_output');\n  }\n  const isVerifiedForAutoPublish = !isRefusalOutput && qcReport.passed && strictContract.pipeline_meta.verification_status === 'VERIFIED';",
      );
      changes.push('Reverted commit 75b1b03 auto-publish bypass and added blocking refusal/no-news headline filter');
    }
    plans.push({
      path: 'apps/banglar-voice-studio/server/pipeline.ts',
      action: 'update',
      summary: 'Restore QC/verification publish gate and block AI refusal headlines from live feed',
      changes,
      originalSha: pipeFile.sha,
      newContent: next,
      changed: next !== pipeFile.content,
    });
  }

  // 5. server/qcGate.ts — restore autopilot_article_depth blocking severity
  {
    let next = qcFile.content;
    const changes: string[] = [];
    const target =
      "    id: 'autopilot_article_depth',\n    label: 'Autopilot Article Depth (300-500 Bangla Words)',\n    passed: articleDepthOk,\n    severity: 'warning',";
    if (next.includes(target)) {
      next = next.replace(
        target,
        "    id: 'autopilot_article_depth',\n    label: 'Autopilot Article Depth (300-500 Bangla Words)',\n    passed: articleDepthOk,\n    severity: 'blocking',",
      );
      changes.push('Restored autopilot_article_depth severity from warning back to blocking');
    }
    plans.push({
      path: 'apps/banglar-voice-studio/server/qcGate.ts',
      action: 'update',
      summary: 'Enforce 300-500 Bangla word depth gate as blocking',
      changes,
      originalSha: qcFile.sha,
      newContent: next,
      changed: next !== qcFile.content,
    });
  }

  // 6. server/memory.ts — fix unclosed string syntax error on line 2954 and localhost leaks
  {
    let next = memFile.content;
    const changes: string[] = [];
    if (next.includes("'https://onrender.com),")) {
      next = next.replaceAll(
        "'https://onrender.com),",
        "'https://banglar-voice-api.onrender.com/api/media/sample_dhaka.jpg'),",
      );
      changes.push('Fixed unclosed string literal and bare onrender.com fallback in hydrateArticleStmt');
    }
    if (next.includes('http://localhost:10000')) {
      next = next.replaceAll('http://localhost:10000', 'https://banglar-voice-studio.vercel.app');
      changes.push('Replaced all localhost:10000 URLs in seed articles/citations with production Vercel domain');
    }
    if (next.includes("safeTenantId === DEFAULT_DB_TENANT_ID ? 'localhost' : null")) {
      next = next.replaceAll(
        "safeTenantId === DEFAULT_DB_TENANT_ID ? 'localhost' : null",
        "safeTenantId === DEFAULT_DB_TENANT_ID ? 'banglar-voice-studio.vercel.app' : null",
      );
      changes.push('Updated default tenant primary_domain from localhost to banglar-voice-studio.vercel.app');
    }
    plans.push({
      path: 'apps/banglar-voice-studio/server/memory.ts',
      action: 'update',
      summary: 'Fix syntax error in cloud hydration fallback and remove localhost domain/URL leaks',
      changes,
      originalSha: memFile.sha,
      newContent: next,
      changed: next !== memFile.content,
    });
  }

  // 7. .github/workflows/autopilot-keepalive.yml — restore workflow deleted in c78f04d
  if (!keepFile.exists) {
    plans.push({
      path: '.github/workflows/autopilot-keepalive.yml',
      action: 'create',
      summary: 'Restore keep-alive workflow targeting Render /api/health every 10 minutes',
      changes: ['Recreates .github/workflows/autopilot-keepalive.yml deleted in commit c78f04d'],
      originalSha: null,
      newContent: RESTORED_KEEPALIVE_YAML,
      changed: true,
    });
  }

  // 8. supabase/migrations/20261223000000_fix_articles_mirror_columns.sql — align public.articles mirror columns
  if (!sqlMigFile.exists) {
    plans.push({
      path: 'supabase/migrations/20261223000000_fix_articles_mirror_columns.sql',
      action: 'create',
      summary: 'Add missing mirror columns to public.articles to eliminate PGRST204 errors',
      changes: ['Adds non-destructive IF NOT EXISTS columns (headline_bn, deck_bn, image_url, etc.) matching server/memory.ts'],
      originalSha: null,
      newContent: ARTICLES_MIRROR_MIGRATION_SQL,
      changed: true,
    });
  }

  return { branch, baseCommitSha, baseTreeSha, plans };
}

app.get('/api/remediate/status', async (_req: Request, res: Response) => {
  const tokenConfigured = Boolean(process.env.GITHUB_TOKEN?.trim());
  if (!tokenConfigured) {
    return res.json({
      tokenConfigured: false,
      canPush: false,
      repo: `${REMEDIATE_OWNER}/${REMEDIATE_REPO}`,
      defaultBranch: 'main',
      reason: 'GITHUB_TOKEN is not configured in server environment.',
    });
  }
  try {
    const repoRes = await ghApiRequest('');
    if (!repoRes.ok || !repoRes.data) {
      return res.json({
        tokenConfigured: true,
        canPush: false,
        repo: `${REMEDIATE_OWNER}/${REMEDIATE_REPO}`,
        defaultBranch: 'main',
        reason: `GitHub API returned HTTP ${repoRes.status}. Verify token validity.`,
      });
    }
    const perms = (repoRes.data.permissions && typeof repoRes.data.permissions === 'object'
      ? repoRes.data.permissions
      : {}) as Record<string, unknown>;
    return res.json({
      tokenConfigured: true,
      canPush: Boolean(perms.push || perms.admin),
      repo: `${REMEDIATE_OWNER}/${REMEDIATE_REPO}`,
      defaultBranch: typeof repoRes.data.default_branch === 'string' ? repoRes.data.default_branch : 'main',
    });
  } catch {
    return res.status(502).json({
      tokenConfigured: true,
      canPush: false,
      repo: `${REMEDIATE_OWNER}/${REMEDIATE_REPO}`,
      defaultBranch: 'main',
      reason: 'Could not reach GitHub API.',
    });
  }
});

app.post('/api/remediate/preview', async (_req: Request, res: Response) => {
  try {
    const { branch, baseCommitSha, plans } = await buildRemediationPlans();
    res.json({
      repo: `${REMEDIATE_OWNER}/${REMEDIATE_REPO}`,
      branch,
      baseCommitSha: baseCommitSha.slice(0, 7),
      changedCount: plans.filter((p) => p.changed).length,
      files: plans.map((p) => ({
        path: p.path,
        action: p.action,
        summary: p.summary,
        changes: p.changes,
        changed: p.changed,
      })),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to build remediation preview.',
    });
  }
});

app.post('/api/remediate/apply', async (req: Request, res: Response) => {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    return res.status(400).json({ error: 'GITHUB_TOKEN secret is required on the server to push fixes.' });
  }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  if (body.confirm !== true) {
    return res.status(400).json({ error: 'Explicit user confirmation is required before pushing.' });
  }
  const mode = body.mode === 'main' ? 'main' : 'branch_pr';

  try {
    const { branch, baseCommitSha, baseTreeSha, plans } = await buildRemediationPlans();
    const changedPlans = plans.filter((p) => p.changed);
    if (changedPlans.length === 0) {
      return res.json({
        ok: true,
        alreadyClean: true,
        message: 'No pending remediation changes found on target branch.',
      });
    }

    const treeItems: Array<{ path: string; mode: string; type: string; sha: string }> = [];
    for (const plan of changedPlans) {
      const blobRes = await ghApiRequest('/git/blobs', 'POST', {
        content: plan.newContent,
        encoding: 'utf-8',
      });
      if (!blobRes.ok || typeof blobRes.data?.sha !== 'string') {
        return res.status(502).json({ error: `Failed to create git blob for ${plan.path}.` });
      }
      treeItems.push({
        path: plan.path,
        mode: '100644',
        type: 'blob',
        sha: blobRes.data.sha,
      });
    }

    const newTreeRes = await ghApiRequest('/git/trees', 'POST', {
      base_tree: baseTreeSha,
      tree: treeItems,
    });
    if (!newTreeRes.ok || typeof newTreeRes.data?.sha !== 'string') {
      return res.status(502).json({ error: 'Failed to create git tree on GitHub.' });
    }

    const commitMessage =
      'fix(prod): fix memory.ts & App.tsx syntax errors, remove localhost:10000 leaks, add /health JSON, enable 14m/60m BST schedule, restore QC gate, keepalive & articles mirror migration';
    const newCommitRes = await ghApiRequest('/git/commits', 'POST', {
      message: commitMessage,
      tree: newTreeRes.data.sha,
      parents: [baseCommitSha],
    });
    if (!newCommitRes.ok || typeof newCommitRes.data?.sha !== 'string') {
      return res.status(502).json({ error: 'Failed to create commit on GitHub.' });
    }
    const newCommitSha = newCommitRes.data.sha;

    if (mode === 'main') {
      const patchRef = await ghApiRequest(`/git/refs/heads/${encodeURIComponent(branch)}`, 'PATCH', {
        sha: newCommitSha,
        force: false,
      });
      if (!patchRef.ok) {
        return res.status(patchRef.status === 422 ? 409 : 502).json({
          error: `Could not update ${branch} (HTTP ${patchRef.status}). Branch may be protected — try Pull Request mode.`,
        });
      }
      return res.json({
        ok: true,
        mode: 'main',
        branch,
        commitSha: newCommitSha,
        commitUrl: `https://github.com/${REMEDIATE_OWNER}/${REMEDIATE_REPO}/commit/${newCommitSha}`,
        filesUpdated: changedPlans.map((p) => p.path),
      });
    }

    const prBranch = `fix/prod-remediation-${Date.now()}`;
    const createRef = await ghApiRequest('/git/refs', 'POST', {
      ref: `refs/heads/${prBranch}`,
      sha: newCommitSha,
    });
    if (!createRef.ok) {
      return res.status(502).json({ error: `Failed to create branch ${prBranch} (HTTP ${createRef.status}).` });
    }

    const prRes = await ghApiRequest('/pulls', 'POST', {
      title: 'Fix localhost URLs, App.tsx typecheck, /health JSON, 14m/60m BST schedule & QC gate',
      head: prBranch,
      base: branch,
      body: [
        '## Production Remediation Summary',
        ...changedPlans.map((p) => `- **\`${p.path}\`**: ${p.changes.join('; ') || p.summary}`),
        '',
        'Applied atomically via Banglar Voice Release Studio.',
      ].join('\n'),
    });

    return res.json({
      ok: true,
      mode: 'branch_pr',
      branch: prBranch,
      commitSha: newCommitSha,
      commitUrl: `https://github.com/${REMEDIATE_OWNER}/${REMEDIATE_REPO}/commit/${newCommitSha}`,
      prUrl: typeof prRes.data?.html_url === 'string' ? prRes.data.html_url : null,
      filesUpdated: changedPlans.map((p) => p.path),
    });
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'GitHub remediation push failed.',
    });
  }
});

async function startServer(): Promise<void> {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Banglar Voice Release Studio listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
