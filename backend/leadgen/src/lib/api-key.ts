// API-key authentication and per-key rate limiting for the public email API.

import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { tooManyRequests, unauthorized, unavailable } from "./errors.js";

const WINDOW_MS = 60_000;

export interface ApiKeyGuardOptions {
  apiKeys: string[];
  /** Requests allowed per key per minute. */
  limitPerMinute: number;
  now?: () => number;
}

/** Constant-time string comparison (hash first so lengths always match). */
function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function readKey(req: FastifyRequest): string | null {
  const header = req.headers["x-api-key"];
  if (typeof header === "string" && header.length > 0) return header;
  if (Array.isArray(header) && header[0]) return header[0];
  return null;
}

/**
 * Builds a Fastify preHandler: requires a valid x-api-key and enforces a
 * fixed-window per-key rate limit. Keys come from EMAIL_API_KEYS.
 */
export function createApiKeyGuard(
  options: ApiKeyGuardOptions,
): (req: FastifyRequest) => Promise<void> {
  const keys = options.apiKeys.map((k) => k.trim()).filter(Boolean);
  const now = options.now ?? Date.now;
  const buckets = new Map<string, { windowStart: number; count: number }>();

  return async (req) => {
    if (keys.length === 0) throw unavailable("Email API is not configured (EMAIL_API_KEYS)");

    const provided = readKey(req);
    if (!provided) throw unauthorized("Missing x-api-key header");

    const matched = keys.find((key) => safeEqual(key, provided));
    if (!matched) throw unauthorized("Invalid API key");

    const current = now();
    let bucket = buckets.get(matched);
    if (!bucket || current - bucket.windowStart >= WINDOW_MS) {
      bucket = { windowStart: current, count: 0 };
      buckets.set(matched, bucket);
    }
    bucket.count += 1;
    if (bucket.count > options.limitPerMinute) {
      throw tooManyRequests("Rate limit exceeded", {
        limit: options.limitPerMinute,
        retryAfterSeconds: Math.ceil((bucket.windowStart + WINDOW_MS - current) / 1000),
      });
    }

    // Keep the map from growing without bound.
    if (buckets.size > 10_000) {
      for (const [key, b] of buckets) {
        if (current - b.windowStart >= WINDOW_MS) buckets.delete(key);
      }
    }
  };
}
