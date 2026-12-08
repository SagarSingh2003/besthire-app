// Collects live gauge values (queues, emails, source health) at scrape time,
// then renders the Prometheus exposition.

import { count, desc } from "drizzle-orm";
import type { Queue } from "bullmq";
import type { Db } from "./client.js";
import { founderEmails, scrapeRuns } from "./schema.js";
import type { LeadgenMetrics } from "../lib/metrics.js";
import type { MetricsCollector } from "../api/routes/metrics.js";

export interface MetricsCollectorInput {
  metrics: LeadgenMetrics;
  db: Db["db"];
  queues: Record<string, Queue>;
  /** How many recent source runs feed the success-rate gauge. */
  recentRuns?: number;
}

export function createMetricsCollector(input: MetricsCollectorInput): MetricsCollector {
  const { metrics, db, queues } = input;
  const recentRuns = input.recentRuns ?? 20;

  return {
    async render(): Promise<string> {
      for (const [queueName, queue] of Object.entries(queues)) {
        const counts = await queue.getJobCounts();
        for (const [state, value] of Object.entries(counts)) {
          metrics.jobs.set({ queue: queueName, state }, Number(value));
        }
      }

      const emailRows = await db
        .select({ tier: founderEmails.tier, status: founderEmails.status, total: count() })
        .from(founderEmails)
        .groupBy(founderEmails.tier, founderEmails.status);
      for (const row of emailRows) {
        metrics.emails.set({ tier: row.tier, status: row.status }, Number(row.total));
      }

      const runs = await db
        .select({ error: scrapeRuns.error })
        .from(scrapeRuns)
        .orderBy(desc(scrapeRuns.startedAt))
        .limit(recentRuns);
      if (runs.length > 0) {
        metrics.sourceSuccessRate.set({}, runs.filter((run) => !run.error).length / runs.length);
      }

      return metrics.registry.render();
    },
  };
}
