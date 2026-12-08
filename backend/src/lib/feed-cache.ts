/**
 * In-memory ranking cache for the candidate feed. Fine for the single-instance
 * PoC; the cache key already includes profile + calibration timestamps, so any
 * change produces a new key, and entries expire after 10 minutes.
 */
export interface CachedRanking {
  expiresAt: number;
  data: unknown;
}

const cache = new Map<string, CachedRanking>();
const TTL_MS = 10 * 60 * 1000;

export function cacheKey(candidateId: string, profileUpdatedAt: Date, calibrationUpdatedAt: Date | null): string {
  return [
    candidateId,
    profileUpdatedAt.getTime(),
    calibrationUpdatedAt ? calibrationUpdatedAt.getTime() : 0,
  ].join(":");
}

export function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.data as T;
}

export function setCached(key: string, data: unknown): void {
  if (cache.size > 500) {
    const now = Date.now();
    for (const [k, v] of cache) if (v.expiresAt < now) cache.delete(k);
  }
  cache.set(key, { expiresAt: Date.now() + TTL_MS, data });
}

export function invalidateCandidate(candidateId: string): void {
  for (const key of cache.keys()) if (key.startsWith(`${candidateId}:`)) cache.delete(key);
}
