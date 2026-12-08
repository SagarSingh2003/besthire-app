import { describe, expect, it } from "vitest";
import type { Queue } from "bullmq";
import {
  DISCOVER_SCHEDULER_ID,
  registerDiscoverScheduler,
} from "../src/workers/scheduler.js";

describe("registerDiscoverScheduler", () => {
  it("upserts the repeatable discover job", async () => {
    const calls: unknown[][] = [];
    const queue = {
      upsertJobScheduler: async (...args: unknown[]) => {
        calls.push(args);
        return {};
      },
    } as unknown as Queue;

    await registerDiscoverScheduler(queue, { everyMs: 1_800_000 });

    expect(calls).toEqual([
      [DISCOVER_SCHEDULER_ID, { every: 1_800_000 }, { name: "discover", data: {} }],
    ]);
  });
});
