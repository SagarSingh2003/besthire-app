// Repeatable discover job: every DISCOVER_INTERVAL_MS (30 min by default).

import type { Queue } from "bullmq";

export const DISCOVER_SCHEDULER_ID = "discover-repeat";

export async function registerDiscoverScheduler(
  queue: Queue,
  options: { everyMs: number },
): Promise<void> {
  await queue.upsertJobScheduler(
    DISCOVER_SCHEDULER_ID,
    { every: options.everyMs },
    { name: "discover", data: {} },
  );
}
