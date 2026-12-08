// Retry policy shared by the HTTP client and BullMQ jobs.
// 429/503 honor Retry-After when present; otherwise full-jitter exponential
// backoff: delay = random(0, min(cap, base * 2^attempt)).

export interface BackoffOptions {
  baseMs?: number;
  capMs?: number;
  maxAttempts?: number;
  rng?: () => number;
}

export const DEFAULT_BACKOFF = {
  baseMs: 2_000,
  capMs: 300_000,
  maxAttempts: 6,
} as const;

/** mulberry32: tiny deterministic PRNG, used for reproducible jitter in tests. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Full-jitter exponential backoff.
 * `attempt` = attempts already made (0 for the first retry).
 */
export function fullJitterDelay(attempt: number, options: BackoffOptions = {}): number {
  const baseMs = options.baseMs ?? DEFAULT_BACKOFF.baseMs;
  const capMs = options.capMs ?? DEFAULT_BACKOFF.capMs;
  const rng = options.rng ?? Math.random;
  const ceiling = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.floor(rng() * ceiling);
}

export function maxAttemptsReached(attempt: number, options: BackoffOptions = {}): boolean {
  return attempt >= (options.maxAttempts ?? DEFAULT_BACKOFF.maxAttempts);
}

/** Parses Retry-After (delta-seconds or HTTP-date) into ms from `now`. */
export function parseRetryAfter(
  value: string | null | undefined,
  now = Date.now(),
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - now);
}

/** 429/503 and network failures (status 0) are worth retrying; 4xx is not. */
export function isRetryableStatus(status: number): boolean {
  return status === 0 || status === 429 || status === 503;
}

export type RetryReason = "retry-after" | "backoff" | "exhausted" | "not-retryable";

export interface RetryDecision {
  retry: boolean;
  delayMs: number;
  reason: RetryReason;
}

export function decideRetry(
  input: { status: number; retryAfter?: string | null; attempt: number; now?: number },
  options: BackoffOptions = {},
): RetryDecision {
  if (!isRetryableStatus(input.status)) {
    return { retry: false, delayMs: 0, reason: "not-retryable" };
  }
  if (maxAttemptsReached(input.attempt, options)) {
    return { retry: false, delayMs: 0, reason: "exhausted" };
  }
  const retryAfterMs = parseRetryAfter(input.retryAfter, input.now);
  if (retryAfterMs !== null) {
    return { retry: true, delayMs: retryAfterMs, reason: "retry-after" };
  }
  return { retry: true, delayMs: fullJitterDelay(input.attempt, options), reason: "backoff" };
}
