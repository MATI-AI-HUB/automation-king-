import assert from 'node:assert/strict';
import test from 'node:test';
import { createAttemptLimiter } from './loginRateLimit.ts';

test('allows up to maxAttempts then blocks with Retry-After', () => {
  let t = 1_000_000;
  const limiter = createAttemptLimiter({ maxAttempts: 3, windowMs: 60_000, now: () => t });
  assert.equal(limiter.consume('ip').allowed, true);
  assert.equal(limiter.consume('ip').allowed, true);
  const third = limiter.consume('ip');
  assert.equal(third.allowed, true);
  assert.equal(third.remaining, 0);
  const blocked = limiter.consume('ip');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec, 60);
});

test('window slides: attempts expire and access returns', () => {
  let t = 5_000;
  const limiter = createAttemptLimiter({ maxAttempts: 2, windowMs: 10_000, now: () => t });
  limiter.consume('ip');
  limiter.consume('ip');
  assert.equal(limiter.consume('ip').allowed, false);
  t += 10_001;
  assert.equal(limiter.consume('ip').allowed, true);
});

test('keys are independent and reset() clears a key', () => {
  const limiter = createAttemptLimiter({ maxAttempts: 1, windowMs: 60_000, now: () => 1 });
  assert.equal(limiter.consume('a').allowed, true);
  assert.equal(limiter.consume('a').allowed, false);
  assert.equal(limiter.consume('b').allowed, true);
  limiter.reset('a');
  assert.equal(limiter.consume('a').allowed, true);
});
