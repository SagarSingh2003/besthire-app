import { describe, expect, it } from "vitest";
import { HostRateLimiter, TokenBucket } from "../src/lib/http/token-bucket.js";

function manualClock(start = 0) {
  let now = start;
  const sleeps: number[] = [];
  return {
    now: () => now,
    sleeps,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      now += ms;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("TokenBucket", () => {
  it("allows a burst up to capacity, then blocks", () => {
    const clock = manualClock();
    const bucket = new TokenBucket({
      capacity: 3,
      refillPerSecond: 1,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
  });

  it("refills over time", () => {
    const clock = manualClock();
    const bucket = new TokenBucket({
      capacity: 2,
      refillPerSecond: 2,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(bucket.tryTake(2)).toBe(true);
    expect(bucket.tryTake()).toBe(false);
    clock.advance(500); // 2 tokens/s * 0.5s = 1 token
    expect(bucket.tryTake()).toBe(true);
  });

  it("take() waits exactly as long as needed", async () => {
    const clock = manualClock();
    const bucket = new TokenBucket({
      capacity: 1,
      refillPerSecond: 1,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(bucket.tryTake()).toBe(true);
    await bucket.take();
    expect(clock.sleeps).toEqual([1000]);
  });
});

describe("HostRateLimiter", () => {
  it("keeps one bucket per host", () => {
    const clock = manualClock();
    const limiter = new HostRateLimiter({
      capacity: 1,
      refillPerSecond: 1,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(limiter.bucketFor("a.com").tryTake()).toBe(true);
    expect(limiter.bucketFor("a.com").tryTake()).toBe(false);
    // A different host is unaffected.
    expect(limiter.bucketFor("b.com").tryTake()).toBe(true);
  });
});
