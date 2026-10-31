import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { limitNewsletterRequest } from '@/lib/newsletter-rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 4096;
const requestSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  website: z.string().max(256).optional(),
});

type Locale = 'bn' | 'en';

function requestLocale(request: Request): Locale {
  const pair = (request.headers.get('cookie') || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith('bv_locale='));
  if (!pair) return 'bn';
  try {
    return decodeURIComponent(pair.slice('bv_locale='.length)) === 'en' ? 'en' : 'bn';
  } catch {
    return 'bn';
  }
}

function message(locale: Locale, en: string, bn: string): string {
  return locale === 'en' ? en : bn;
}

function failure(locale: Locale, status: number, code: string, text: string, retryAfterSeconds?: number) {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (retryAfterSeconds) headers['Retry-After'] = String(retryAfterSeconds);
  return NextResponse.json({ success: false, error: code, message: text }, { status, headers });
}

async function readLimitedJson(request: Request): Promise<{ value: unknown; tooLarge: boolean }> {
  const reader = request.body?.getReader();
  if (!reader) return { value: null, tooLarge: false };
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return { value: null, tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { value: null, tooLarge: false };
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), tooLarge: false };
  } catch {
    return { value: null, tooLarge: false };
  }
}

export async function POST(request: Request) {
  const locale = requestLocale(request);
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return failure(locale, 413, 'request_too_large', message(locale, 'Request is too large.', 'অনুরোধটি অনেক বড়।'));
  }

  const rate = await limitNewsletterRequest(request);
  if (!rate.allowed) {
    return failure(
      locale,
      429,
      'too_many_requests',
      message(locale, 'Too many attempts. Please try again later.', 'অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'),
      rate.retryAfterSeconds,
    );
  }

  const body = await readLimitedJson(request);
  if (body.tooLarge) {
    return failure(locale, 413, 'request_too_large', message(locale, 'Request is too large.', 'অনুরোধটি অনেক বড়।'));
  }
  const parsed = requestSchema.safeParse(body.value);
  if (!parsed.success) {
    return failure(locale, 400, 'invalid_email', message(locale, 'Enter a valid email address.', 'সঠিক ইমেইল ঠিকানা লিখুন।'));
  }
  if (parsed.data.website?.trim()) {
    return failure(locale, 400, 'invalid_request', message(locale, 'Unable to process this request.', 'অনুরোধটি গ্রহণ করা যায়নি।'));
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return failure(locale, 503, 'newsletter_unavailable', message(locale, 'Subscription is temporarily unavailable. Please try again later.', 'সাবস্ক্রিপশন এখন সম্ভব হচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।'));
  }

  try {
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const startedAt = performance.now();
    const { data, error } = await supabase.rpc('subscribe_and_queue_newsletter', {
      p_email: parsed.data.email,
    });
    const queueDurationMs = Math.max(0, Number((performance.now() - startedAt).toFixed(1)));

    // The SQL RPC commits subscriber upsert and pgmq.send in one transaction.
    // An already-active subscriber is also a durable success, but is not re-enqueued.
    const durableResult = data?.success === true && (data?.queued === true || data?.already_active === true);
    if (error || !durableResult) {
      return failure(locale, 503, 'newsletter_unavailable', message(locale, 'Subscription is temporarily unavailable. Please try again later.', 'সাবস্ক্রিপশন এখন সম্ভব হচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।'));
    }

    const alreadyActive = data.already_active === true;
    const response = NextResponse.json({
      success: true,
      queued: data.queued === true,
      alreadySubscribed: alreadyActive,
      message: alreadyActive
        ? message(locale, 'You are already subscribed.', 'আপনি ইতোমধ্যে সাবস্ক্রাইব করেছেন।')
        : message(locale, 'Thank you! Your email has been registered.', 'ধন্যবাদ! আপনার ইমেইল সফলভাবে নিবন্ধিত হয়েছে।'),
    }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    response.headers.set('Server-Timing', `newsletter-queue;dur=${queueDurationMs}`);
    return response;
  } catch {
    return failure(locale, 503, 'newsletter_unavailable', message(locale, 'Subscription is temporarily unavailable. Please try again later.', 'সাবস্ক্রিপশন এখন সম্ভব হচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।'));
  }
}
