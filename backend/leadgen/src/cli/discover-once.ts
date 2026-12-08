#!/usr/bin/env node
// `npm run discover:once` - enqueue one discover job (for cron/GitHub Actions
// when the worker service is already running elsewhere).

import "dotenv/config";
import { parseConfig } from "../lib/config.js";
import { closeQueues, createQueues } from "../lib/queues/queues.js";
import { createWorkerConnection } from "../workers/index.js";

async function main(): Promise<void> {
  const config = parseConfig(process.env);
  const connection = createWorkerConnection(config.REDIS_URL);
  const queues = createQueues(connection, { attempts: config.RETRY_MAX_ATTEMPTS });
  try {
    const job = await queues.discover.add("discover", {});
    console.log(`enqueued discover job ${job.id}`);
  } finally {
    await closeQueues(queues);
    await connection.quit();
  }
}

void main();
