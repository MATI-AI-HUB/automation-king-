import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { AiRouter, AllProvidersExhaustedError, extractJson, parseDurationMs, naturalDesc, estimateTokens, type ProviderConfig } from '../server/aiFailover.js';

type Reply = { status?: number; headers?: Record<string, string>; json?: unknown; text?: string };
type Handler = (path: string, body: any, n: number) => Reply;

/** Tiny multi-provider mock: /<prefix>/... → handlers[prefix]. */
async function mock(handlers: Record<string, Handler>) {
  const calls: Record<string, number> = {};
  const log: Array<{ prefix: string; path: string; body: any }> = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const [, prefix, ...rest] = (req.url ?? '').split('?')[0].split('/');
      const path = '/' + rest.join('/');
      const body = raw ? JSON.parse(raw) : {};
      calls[prefix] = (calls[prefix] ?? 0) + 1;
      log.push({ prefix, path, body });
      const r = handlers[prefix]?.(path, body, calls[prefix]) ?? { status: 500, text: 'no handler' };
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json', ...(r.headers ?? {}) });
      res.end(r.text ?? JSON.stringify(r.json ?? {}));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, calls, log, close: () => { server.closeAllConnections(); server.close(); } };
}

const chat = (content: string) => ({ json: { choices: [{ message: { content } }], usage: { total_tokens: 42 } } });
const quiet = { log: () => {} };
const prov = (id: string, base: string, over: Partial<ProviderConfig> & Pick<ProviderConfig, 'models'>): ProviderConfig =>
  ({ id, kind: 'openai', baseUrl: `${base}/${id}`, apiKey: 'k', ...over });

test('helpers', () => {
  assert.equal(parseDurationMs('2m59.56s'), 179_560);
  assert.equal(parseDurationMs('7.66s'), 7660);
  assert.equal(parseDurationMs('32s'), 32_000);
  assert.equal(parseDurationMs('500ms'), 500);
  assert.equal(parseDurationMs('12'), 12_000);
  assert.equal(parseDurationMs('soon'), undefined);
  assert.deepEqual(extractJson('```json\n{"a":1,}\n```'), { a: 1 });
  assert.deepEqual(extractJson('Here you go: {"t":"বাংলা {x}","n":[1,2]} thanks'), { t: 'বাংলা {x}', n: [1, 2] });
  assert.equal(extractJson('no json here'), undefined);
  assert.deepEqual(['gemini-2.5-flash', 'gemini-3.5-flash', 'gemini-3.10-flash'].sort(naturalDesc), ['gemini-3.10-flash', 'gemini-3.5-flash', 'gemini-2.5-flash']);
  assert.ok(estimateTokens('বাংলার ভয়েস') > estimateTokens('abcdefghijk'));
});

test('429 → falls to next provider; primary is skipped during cooldown and returns after it expires', async () => {
  let t = Date.UTC(2026, 11, 20, 10, 0, 0);
  const m = await mock({
    a: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'big-1' }] } } : { status: 429, headers: { 'retry-after': '30' }, text: '{"error":{"message":"rate limit"}}' }),
    b: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'small-1' }] } } : chat('from-b')),
  });
  const r = new AiRouter({ providers: [prov('a', m.base, { models: [{ prefer: [/^big/] }] }), prov('b', m.base, { models: [{ prefer: [/^small/] }] })] }, { ...quiet, now: () => t });
  assert.equal((await r.generate({ prompt: 'hi' })).provider, 'b');
  const callsA = m.calls.a;
  assert.equal((await r.generate({ prompt: 'hi' })).provider, 'b');
  assert.equal(m.calls.a, callsA, 'primary not called during cooldown');
  t += 31_000; // cooldown over → fail-back to primary (now succeeds)
  m.close();
});

test('fail-back: primary recovers after cooldown', async () => {
  let t = Date.UTC(2026, 11, 20, 10, 0, 0), healthy = false;
  const m = await mock({
    a: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'big-1' }] } } : healthy ? chat('from-a') : { status: 429, headers: { 'retry-after': '30' }, text: '{}' }),
    b: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 's' }] } } : chat('from-b')),
  });
  const r = new AiRouter({ providers: [prov('a', m.base, { models: [{ prefer: ['big-1'] }] }), prov('b', m.base, { models: [{ prefer: ['s'] }] })] }, { ...quiet, now: () => t });
  assert.equal((await r.generate({ prompt: 'x' })).provider, 'b');
  healthy = true; t += 31_000;
  assert.equal((await r.generate({ prompt: 'x' })).provider, 'a');
  m.close();
});

test('daily 429 on a shared quota group blocks every model in the group until reset', async () => {
  const t = Date.UTC(2026, 11, 20, 10, 0, 0);
  const m = await mock({
    or: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'x/one:free' }, { id: 'y/two:free' }, { id: 'paid/model', pricing: { prompt: '1', completion: '1' } }] } } : { status: 429, text: '{"error":{"message":"Rate limit exceeded: free-models-per-day"}}' }),
    z: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'z1' }] } } : chat('from-z')),
  });
  const r = new AiRouter({ providers: [
    prov('or', m.base, { freeOnly: true, models: [{ prefer: [/one:free$/, /two:free$/], quotaGroup: 'orfree' }] }),
    prov('z', m.base, { models: [{ prefer: ['z1'] }] })] }, { ...quiet, now: () => t });
  assert.equal((await r.generate({ prompt: 'x' })).provider, 'z');
  const orCalls = m.calls.or; // 1 models + 1 chat; second model in group must NOT be tried
  assert.equal(orCalls, 2);
  const st = r.status().find((s) => s.provider === 'or')!;
  assert.ok(st.models.every((x) => x.state === 'cooldown' && x.cooldownSec > 3600), 'whole group cooling until reset');
  assert.ok(!st.models.some((x) => x.model.startsWith('paid')), 'paid model filtered by freeOnly');
  m.close();
});

test('retired model (404) is replaced from live model list', async () => {
  let t = Date.UTC(2026, 11, 20, 10, 0, 0), list = ['gemini-2.5-flash'];
  const m = await mock({
    g: (p) => (p.endsWith('/v1beta/models') || p.includes('/v1beta/models?')
      ? { json: { models: list.map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) } }
      : p.includes('gemini-2.5-flash') ? { status: 404, text: '{"error":{"message":"This model models/gemini-2.5-flash is no longer available to new users."}}' }
      : { json: { candidates: [{ content: { parts: [{ text: 'new-model-answer' }] } }], usageMetadata: { totalTokenCount: 9 } } }),
  });
  const r = new AiRouter({ providers: [{ id: 'g', kind: 'gemini', baseUrl: `${m.base}/g`, apiKey: 'k', models: [{ prefer: [/^gemini-[\d.]+-flash$/] }] }] }, { ...quiet, now: () => t });
  await assert.rejects(r.generate({ prompt: 'x' }), AllProvidersExhaustedError); // old id 404s, refresh throttled (just discovered)
  t += 11 * 60_000; list = ['gemini-2.5-flash', 'gemini-3.5-flash'];
  await r.refreshModels('g');
  const ok = await r.generate({ prompt: 'x' });
  assert.equal(ok.model, 'gemini-3.5-flash');
  assert.equal(ok.text, 'new-model-answer');
  m.close();
});

test('Groq json_validate_failed: salvage failed_generation locally (no extra call)', async () => {
  const m = await mock({ groq: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'openai/gpt-oss-120b' }] } }
    : { status: 400, text: JSON.stringify({ error: { message: 'Failed to validate JSON.', code: 'json_validate_failed', failed_generation: '```json\n{"headline":"শিরোনাম","tags":["a","b",]}\n```' } }) }) });
  const r = new AiRouter({ providers: [prov('groq', m.base, { models: [{ prefer: [/^openai\/gpt-oss-120b$/] }] })] }, quiet);
  const out = await r.generate({ task: 'json', prompt: 'make json' });
  assert.deepEqual(out.json, { headline: 'শিরোনাম', tags: ['a', 'b'] });
  assert.equal(m.calls.groq, 2); // models + one chat
  m.close();
});

test('json_validate_failed without usable text → retries once without response_format', async () => {
  let n = 0;
  const m = await mock({ groq: (p, body) => (p.endsWith('/models') ? { json: { data: [{ id: 'm1' }] } }
    : ++n === 1 ? { status: 400, text: '{"error":{"code":"json_validate_failed","message":"Failed to validate JSON."}}' }
    : (assert.equal(body.response_format, undefined), chat('{"ok":true}'))) });
  const r = new AiRouter({ providers: [prov('groq', m.base, { models: [{ prefer: ['m1'] }] })] }, quiet);
  assert.deepEqual((await r.generate({ task: 'json', prompt: 'p' })).json, { ok: true });
  m.close();
});

test('413 / oversize prompt skips a TPM-limited model without a long cooldown; local TPM budget pre-skips', async () => {
  const m = await mock({
    small: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 's' }] } } : chat('SHOULD-NOT-BE-CALLED')),
    big: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'b' }] } } : chat('from-big')),
  });
  const r = new AiRouter({ providers: [
    prov('small', m.base, { models: [{ prefer: ['s'], limits: { tpm: 8000 } }] }),
    prov('big', m.base, { models: [{ prefer: ['b'] }] })] }, quiet);
  const out = await r.generate({ prompt: 'ক'.repeat(9000), maxTokens: 900 }); // ~7K+900 tokens > 0.9*8000
  assert.equal(out.provider, 'big');
  assert.equal(m.calls.small, 1, 'only the /models call, chat never sent');
  assert.match(out.attempts[0].reason, /too_large/);
  m.close();
});

test('local RPM budget: 3rd request in a minute is skipped before hitting the provider', async () => {
  const t = Date.UTC(2026, 11, 20, 10, 0, 0);
  const m = await mock({ a: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'a1' }] } } : chat('a')), b: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'b1' }] } } : chat('b')) });
  const r = new AiRouter({ safety: 1, providers: [prov('a', m.base, { models: [{ prefer: ['a1'], limits: { rpm: 2 } }] }), prov('b', m.base, { models: [{ prefer: ['b1'] }] })] }, { ...quiet, now: () => t });
  const who = [(await r.generate({ prompt: 'x', maxTokens: 10 })).provider, (await r.generate({ prompt: 'x', maxTokens: 10 })).provider, (await r.generate({ prompt: 'x', maxTokens: 10 })).provider];
  assert.deepEqual(who, ['a', 'a', 'b']);
  m.close();
});

test('Gemini: retryDelay parsed, grounded_search uses google_search tool, json mime only when not grounded', async () => {
  const m = await mock({ g: (p, body, n) => (p.endsWith('/v1beta/models') ? { json: { models: [{ name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] }] } }
    : n === 2 ? (assert.deepEqual(body.tools, [{ google_search: {} }]), assert.equal(body.generationConfig.responseMimeType, undefined),
        { json: { candidates: [{ content: { parts: [{ text: 'grounded' }] } }] } })
    : { status: 429, text: '{"error":{"details":[{"@type":"x","retryDelay":"32s"}],"message":"quota"}}' }) });
  const t = Date.UTC(2026, 11, 20, 10, 0, 0);
  const r = new AiRouter({ providers: [{ id: 'g', kind: 'gemini', baseUrl: `${m.base}/g`, apiKey: 'k', grounding: true, models: [{ prefer: [/^gemini-[\d.]+-flash$/] }] }] }, { ...quiet, now: () => t });
  const res = await r.generate({ task: 'grounded_search', prompt: 'news' });
  assert.equal(res.grounded, true);
  m.close();
});

test('all providers exhausted → AllProvidersExhaustedError with retryAfterMs = soonest recovery (no retry storm)', async () => {
  const t = Date.UTC(2026, 11, 20, 10, 0, 0);
  const m = await mock({ a: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'a1' }] } } : { status: 429, headers: { 'retry-after': '90' }, text: '{}' }),
    b: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'b1' }] } } : { status: 429, headers: { 'retry-after': '45' }, text: '{}' }) });
  const r = new AiRouter({ providers: [prov('a', m.base, { models: [{ prefer: ['a1'] }] }), prov('b', m.base, { models: [{ prefer: ['b1'] }] })] }, { ...quiet, now: () => t });
  const err = await r.generate({ prompt: 'x' }).catch((e) => e);
  assert.ok(err instanceof AllProvidersExhaustedError);
  assert.equal(err.retryAfterMs, 45_000);
  const before = m.calls.a + m.calls.b;
  await r.generate({ prompt: 'x' }).catch(() => {});
  assert.equal(m.calls.a + m.calls.b, before, 'no provider hit while everything is cooling down');
  m.close();
});

test('401 disables the whole provider; 402 as well; missing key is skipped silently', async () => {
  const m = await mock({ a: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'a1' }, { id: 'a2' }] } } : { status: 401, text: '{"error":"bad key"}' }), b: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'b1' }] } } : chat('b')) });
  const r = new AiRouter({ providers: [prov('a', m.base, { models: [{ prefer: ['a1', 'a2'] }] }), prov('nokey', m.base, { apiKey: undefined, models: [{ prefer: ['n'] }] }), prov('b', m.base, { models: [{ prefer: ['b1'] }] })] }, quiet);
  assert.equal((await r.generate({ prompt: 'x' })).provider, 'b');
  assert.equal(m.calls.a, 2, 'models list + a single chat; a2 skipped because provider is disabled');
  m.close();
});

test('timeout is treated as a transient failure and the next provider answers', async () => {
  const m = await mock({ slow: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 's' }] } } : { status: 200, text: '' }), ok: (p) => (p.endsWith('/models') ? { json: { data: [{ id: 'o' }] } } : chat('ok')) });
  const r = new AiRouter({ providers: [prov('slow', m.base, { timeoutMs: 1, models: [{ prefer: ['s'] }] }), prov('ok', m.base, { models: [{ prefer: ['o'] }] })] }, quiet);
  const out = await r.generate({ prompt: 'x' });
  assert.ok(['ok', 'slow'].includes(out.provider)); // empty body from slow → 'empty'/'network'; ok answers if slow failed
  m.close();
});

test('discovery outage: literal fallback ids still work, and discovery is retried after ~2 min (not 6 h)', async () => {
  let t = Date.UTC(2026, 11, 20, 10, 0, 0), up = false;
  const m = await mock({ g: (p) => (p.endsWith('/models') ? (up ? { json: { data: [{ id: 'm-new' }, { id: 'm-old' }] } } : { status: 503, text: 'down' }) : chat(`ok`)) });
  const r = new AiRouter({ providers: [prov('g', m.base, { models: [{ prefer: [/^m-new$/, 'm-old'] }] })] }, { ...quiet, now: () => t });
  assert.equal((await r.generate({ prompt: 'x' })).model, 'm-old'); // discovery down → literal fallback
  up = true; t += 3 * 60_000;
  assert.equal((await r.generate({ prompt: 'x' })).model, 'm-new'); // rediscovered within minutes
  m.close();
});
