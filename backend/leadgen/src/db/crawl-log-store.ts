// Persists every HTTP attempt to crawl_log.

import type { Db } from "./client.js";
import { crawlLog } from "./schema.js";
import type { CrawlAttempt } from "../lib/http/http-client.js";

export interface CrawlLogStore {
  record(attempt: CrawlAttempt): Promise<void>;
}

export class DrizzleCrawlLogStore implements CrawlLogStore {
  constructor(private readonly db: Db["db"]) {}

  async record(attempt: CrawlAttempt): Promise<void> {
    await this.db.insert(crawlLog).values({
      url: attempt.url,
      host: attempt.host,
      statusCode: attempt.statusCode ?? null,
      attempt: attempt.attempt,
      error: attempt.error ?? null,
    });
  }
}
