export interface AttemptLimiterOptions {
  maxAttempts: number;
  windowMs: number;
  now?: () => number;
}

export interface AttemptResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

/**
 * Small in-memory sliding-window limiter for sign-in endpoints.
 * Every call to consume() counts as one attempt for the key; reset() clears it
 * (used after a successful sign-in). Memory is bounded by pruning stale keys.
 */
export function createAttemptLimiter(options: AttemptLimiterOptions) {
  const { maxAttempts, windowMs } = options;
  const now = options.now ?? Date.now;
  const hits = new Map<string, number[]>();
  const MAX_KEYS = 5000;

  function prune(t: number) {
    for (const [key, stamps] of hits) {
      const fresh = stamps.filter((s) => t - s < windowMs);
      if (fresh.length === 0) hits.delete(key);
      else hits.set(key, fresh);
    }
  }

  return {
    consume(key: string): AttemptResult {
      const t = now();
      if (hits.size > MAX_KEYS) prune(t);
      const fresh = (hits.get(key) ?? []).filter((s) => t - s < windowMs);
      if (fresh.length >= maxAttempts) {
        hits.set(key, fresh);
        const retryAfterMs = fresh[0] + windowMs - t;
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)), remaining: 0 };
      }
      fresh.push(t);
      hits.set(key, fresh);
      return { allowed: true, retryAfterSec: 0, remaining: maxAttempts - fresh.length };
    },
    reset(key: string) {
      hits.delete(key);
    },
  };
}
