import { describe, expect, it } from "vitest";
import {
  createSeededRng,
  decideRetry,
  fullJitterDelay,
  parseRetryAfter,
} from "../src/lib/http/backoff.js";
import {
  createJobBackoffStrategy,
  hashString,
} from "../src/lib/queues/backoff.js";

describe("fullJitterDelay", () => {
  it("is deterministic with a seeded RNG", () => {
    const run = (seed: number) => {
      const rng = createSeededRng(seed);
      return [0, 1, 2, 3].map((attempt) => fullJitterDelay(attempt, { rng }));
    };
    expect(run(42)).toEqual(run(42));
    expect(run(42)).not.toEqual(run(7));
  });

  it("stays inside [0, min(cap, base * 2^attempt))", () => {
    const rng = createSeededRng(1234);
    for (let attempt = 0; attempt < 12; attempt++) {
      const ceiling = Math.min(300_000, 2_000 * 2 ** attempt);
      for (let i = 0; i < 50; i++) {
        const delay = fullJitterDelay(attempt, { rng });
        expect(delay).toBeGreaterThanOrEqual(0);
        expect(delay).toBeLessThan(ceiling);
      }
    }
  });

  it("caps the ceiling at five minutes", () => {
    const rng = createSeededRng(9);
    for (let i = 0; i < 100; i++) {
      expect(fullJitterDelay(50, { rng })).toBeLessThan(300_000);
    }
  });
});

describe("parseRetryAfter", () => {
  it("parses delta-seconds", () => {
    expect(parseRetryAfter("120")).toBe(120_000);
    expect(parseRetryAfter("0")).toBe(0);
  });

  it("parses an HTTP date relative to now", () => {
    const now = Date.parse("2026-12-07T00:00:00Z");
    expect(parseRetryAfter("Mon, 07 Dec 2026 00:01:00 GMT", now)).toBe(60_000);
  });

  it("returns null for missing or garbage values", () => {
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("")).toBeNull();
    expect(parseRetryAfter("soon")).toBeNull();
  });
});

describe("decideRetry", () => {
  const seeded = { rng: createSeededRng(5) };

  it("honors Retry-After on 429", () => {
    expect(decideRetry({ status: 429, retryAfter: "30", attempt: 1 }, seeded)).toEqual({
      retry: true,
      delayMs: 30_000,
      reason: "retry-after",
    });
  });

  it("falls back to full jitter without Retry-After", () => {
    const decision = decideRetry({ status: 503, attempt: 2 }, seeded);
    expect(decision.retry).toBe(true);
    expect(decision.reason).toBe("backoff");
    expect(decision.delayMs).toBe(
      fullJitterDelay(2, { rng: createSeededRng(5) }),
    );
  });

  it("does not retry non-retryable statuses", () => {
    expect(decideRetry({ status: 404, attempt: 1 }, seeded)).toMatchObject({ retry: false });
    expect(decideRetry({ status: 500, attempt: 1 }, seeded)).toMatchObject({ retry: false });
  });

  it("gives up after six attempts", () => {
    expect(decideRetry({ status: 429, attempt: 6 }, seeded)).toEqual({
      retry: false,
      delayMs: 0,
      reason: "exhausted",
    });
    expect(decideRetry({ status: 429, attempt: 5 }, seeded).retry).toBe(true);
  });
});

describe("BullMQ job backoff", () => {
  it("hashes ids stably", () => {
    expect(hashString("job-1")).toBe(hashString("job-1"));
    expect(hashString("job-1")).not.toBe(hashString("job-2"));
  });

  it("is reproducible per job id and attempt, and capped", () => {
    const strategy = createJobBackoffStrategy();
    const first = strategy(1, undefined, undefined, { id: "job-1" });
    expect(strategy(1, undefined, undefined, { id: "job-1" })).toBe(first);
    expect(strategy(1, undefined, undefined, { id: "job-2" })).not.toBe(first);
    expect(strategy(40, undefined, undefined, { id: "job-1" })).toBeLessThan(300_000);
  });
});
