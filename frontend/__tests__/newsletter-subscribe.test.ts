import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ rpc }),
}));

describe('POST /api/newsletter/subscribe', () => {
  beforeEach(() => {
    vi.resetModules();
    rpc.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
    delete process.env.SUPABASE_URL;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  });

  async function post(body: unknown, options: { ip?: string; locale?: 'bn' | 'en'; contentLength?: string } = {}) {
    const { POST } = await import('../app/api/newsletter/subscribe/route');
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-vercel-forwarded-for': options.ip || '198.51.100.10',
      'x-forwarded-for': options.ip || '198.51.100.10',
    };
    if (options.locale) headers.cookie = `bv_locale=${options.locale}`;
    if (options.contentLength) headers['content-length'] = options.contentLength;
    return POST(new Request('https://example.com/api/newsletter/subscribe', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }));
  }

  it('rejects invalid email without touching Supabase', async () => {
    const response = await post({ email: 'not-an-email' });
    expect(response.status).toBe(400);
    expect((await response.json()).message).toContain('ইমেইল');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('fails closed when the service role key is missing', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const response = await post({ email: 'reader@example.com' });
    expect(response.status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects a filled honeypot without touching Supabase', async () => {
    const response = await post({ email: 'bot@example.com', website: 'https://spam.invalid' });
    expect(response.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects oversized request bodies before calling Supabase', async () => {
    const response = await post({ email: 'reader@example.com' }, { contentLength: '8192' });
    expect(response.status).toBe(413);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('enforces the body cap when Content-Length is absent', async () => {
    const { POST } = await import('../app/api/newsletter/subscribe/route');
    const response = await POST(new Request('https://example.com/api/newsletter/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.40' },
      body: JSON.stringify({ email: 'reader@example.com', extra: 'x'.repeat(5000) }),
    }));
    expect(response.status).toBe(413);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('normalizes email and reports only after the transactional queue RPC confirms durable enqueue', async () => {
    rpc.mockResolvedValue({ data: { success: true, queued: true, already_active: false }, error: null });
    const response = await post({ email: ' Reader@Example.com ' });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ success: true, queued: true, alreadySubscribed: false });
    expect(rpc).toHaveBeenCalledWith('subscribe_and_queue_newsletter', { p_email: 'reader@example.com' });
    const timing = response.headers.get('server-timing');
    expect(timing).toMatch(/^newsletter-queue;dur=\d+(\.\d+)?$/);
    expect(Number(timing?.match(/dur=([\d.]+)/)?.[1])).toBeLessThan(200);
  });

  it('treats an already-active subscriber as durable idempotent success without re-enqueueing', async () => {
    rpc.mockResolvedValue({ data: { success: true, queued: false, already_active: true }, error: null });
    const response = await post({ email: 'reader@example.com' }, { locale: 'en', ip: '198.51.100.11' });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({
      success: true,
      queued: false,
      alreadySubscribed: true,
      message: 'You are already subscribed.',
    });
  });

  it('fails closed if the RPC response does not confirm a queue or existing active subscription', async () => {
    rpc.mockResolvedValue({ data: { success: true, queued: false }, error: null });
    const response = await post({ email: 'reader@example.com' }, { ip: '198.51.100.12' });
    expect(response.status).toBe(503);
  });

  it('returns a localized rate-limit response and makes no extra queue RPC after five attempts', async () => {
    rpc.mockResolvedValue({ data: { success: true, queued: true }, error: null });
    const ip = '203.0.113.7';
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await post({ email: `reader${i}@example.com` }, { ip, locale: 'en' })).status);
    }
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
    expect(rpc).toHaveBeenCalledTimes(5);
    const limited = await post({ email: 'reader@example.com' }, { ip, locale: 'en' });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    expect((await limited.json()).message).toContain('Too many attempts');
  });

  it('does not let caller-controlled x-forwarded-for values bypass the fallback limiter', async () => {
    rpc.mockResolvedValue({ data: { success: true, queued: true }, error: null });
    const { POST } = await import('../app/api/newsletter/subscribe/route');
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const response = await POST(new Request('https://example.com/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `spoof-${i}` },
        body: JSON.stringify({ email: `spoof${i}@example.com` }),
      }));
      statuses.push(response.status);
    }
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
    expect(rpc).toHaveBeenCalledTimes(5);
  });
});
