import { Redis } from "ioredis";

/**
 * BullMQ worker bootstrap.
 *
 * BullMQ requires `maxRetriesPerRequest: null` on the connection used by
 * workers. Queue definitions and processors are added in later stages.
 */
export function createWorkerConnection(redisUrl: string): Redis {
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}
