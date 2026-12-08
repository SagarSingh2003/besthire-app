// BullMQ custom backoff: the same full-jitter policy as the HTTP client, but
// seeded per job + attempt so a given job's delays are reproducible.

import {
  createSeededRng,
  fullJitterDelay,
  type BackoffOptions,
} from "../http/backoff.js";

export const JOB_BACKOFF_TYPE = "besthire-jitter";

/** Stable 32-bit FNV-1a hash, used to seed jitter per job. */
export function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * delay = random(0, min(cap, base * 2^(attemptsMade - 1))), deterministic for
 * a given job id + attempt.
 */
export function createJobBackoffStrategy(
  options: BackoffOptions = {},
): (attemptsMade: number, type?: string, err?: Error, job?: { id?: string }) => number {
  return (attemptsMade, _type, _err, job) => {
    const seed = hashString(`${job?.id ?? "job"}:${attemptsMade}`);
    return fullJitterDelay(Math.max(0, attemptsMade - 1), {
      ...options,
      rng: createSeededRng(seed),
    });
  };
}
