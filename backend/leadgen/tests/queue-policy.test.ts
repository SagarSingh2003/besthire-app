import { describe, expect, it } from "vitest";
import type { Job } from "bullmq";
import { deadLetterData, isExhausted } from "../src/lib/queues/worker.js";

const fakeJob = (overrides: Partial<Job>): Job =>
  ({
    id: "job-1",
    data: { firstName: "Jane" },
    attemptsMade: 1,
    opts: { attempts: 6 },
    ...overrides,
  }) as unknown as Job;

describe("queue retry policy", () => {
  it("is exhausted only when every attempt was used", () => {
    expect(isExhausted(fakeJob({ attemptsMade: 5 }))).toBe(false);
    expect(isExhausted(fakeJob({ attemptsMade: 6 }))).toBe(true);
    // Jobs without an attempts option get a single try.
    expect(isExhausted(fakeJob({ attemptsMade: 1, opts: {} }))).toBe(true);
  });

  it("builds replayable dead-letter data", () => {
    const data = deadLetterData(
      "guess-emails",
      fakeJob({ attemptsMade: 6 }),
      new Error("boom"),
    );
    expect(data).toMatchObject({
      queue: "guess-emails",
      payload: { firstName: "Jane" },
      originalJobId: "job-1",
      failedReason: "boom",
      attemptsMade: 6,
    });
    expect(new Date(data.failedAt).toString()).not.toBe("Invalid Date");
  });
});
