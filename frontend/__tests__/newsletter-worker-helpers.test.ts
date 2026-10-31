import { describe, expect, it } from 'vitest';
import {
  constantTimeEqual,
  deliveryFailureCode,
  idempotencyKey,
  NEWSLETTER_MAX_ATTEMPTS,
  parseNewsletterMessage,
  retryDelaySeconds,
  shouldDeadLetter,
} from '../../supabase/functions/send-newsletter/worker-helpers';

describe('newsletter worker helpers', () => {
  it('compares non-empty worker secrets and rejects empty or mismatched values', () => {
    expect(constantTimeEqual('secret-a', 'secret-a')).toBe(true);
    expect(constantTimeEqual('secret-a', 'secret-b')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(false);
  });

  it('validates and normalizes only bounded email payloads', () => {
    expect(parseNewsletterMessage({ email: ' Reader@Example.com ', subscriber_id: 'abc' })).toEqual({
      email: 'reader@example.com',
      subscriber_id: 'abc',
    });
    expect(parseNewsletterMessage({ email: 'invalid' })).toBeNull();
    expect(parseNewsletterMessage({ email: 'x'.repeat(255) + '@example.com' })).toBeNull();
    expect(parseNewsletterMessage(null)).toBeNull();
  });

  it('generates one stable Resend idempotency key per queue message', () => {
    expect(idempotencyKey(42)).toBe('bv-newsletter-42');
    expect(() => idempotencyKey(0)).toThrow('invalid_message_id');
    expect(() => idempotencyKey(Number.MAX_SAFE_INTEGER + 1)).toThrow('invalid_message_id');
  });

  it('uses capped exponential retry and a finite dead-letter threshold', () => {
    expect(retryDelaySeconds(1)).toBe(15);
    expect(retryDelaySeconds(2)).toBe(30);
    expect(retryDelaySeconds(3)).toBe(60);
    expect(retryDelaySeconds(8)).toBe(1920);
    expect(retryDelaySeconds(99)).toBe(1920);
    expect(NEWSLETTER_MAX_ATTEMPTS).toBe(8);
    expect(shouldDeadLetter(7)).toBe(false);
    expect(shouldDeadLetter(8)).toBe(true);
  });

  it('reduces provider responses to non-sensitive retry codes', () => {
    expect(deliveryFailureCode(429)).toBe('provider_rate_limited');
    expect(deliveryFailureCode(503)).toBe('provider_server_error');
    expect(deliveryFailureCode(422)).toBe('provider_request_error');
    expect(deliveryFailureCode(undefined, true)).toBe('provider_timeout');
    expect(deliveryFailureCode()).toBe('provider_network_error');
  });
});
