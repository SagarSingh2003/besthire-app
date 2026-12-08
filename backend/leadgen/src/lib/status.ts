// GET /v1/status data: aggregates over companies, emails, runs and events.

import { count, desc, isNotNull } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { companies, events, founderEmails, scrapeRuns } from "../db/schema.js";

export interface StatusSnapshot {
  totalsByStatus: Array<{ status: string; count: number }>;
  skipReasons: Array<{ reason: string; count: number }>;
  emailsByTier: Array<{ tier: string; count: number }>;
  recentRuns: Array<{
    id: string;
    source: string;
    startedAt: string;
    finishedAt: string | null;
    itemsFound: number;
    itemsNew: number;
    error: string | null;
  }>;
  recentEvents: Array<{
    id: string;
    ts: string;
    level: string;
    kind: string;
    companyId: string | null;
    detail: Record<string, unknown> | null;
  }>;
}

export interface StatusProvider {
  snapshot(): Promise<StatusSnapshot>;
}

export class DrizzleStatusProvider implements StatusProvider {
  constructor(private readonly db: Db["db"]) {}

  async snapshot(): Promise<StatusSnapshot> {
    const [totalsByStatus, skipReasons, emailsByTier, recentRuns, recentEvents] = await Promise.all([
      this.db.select({ status: companies.status, count: count() }).from(companies).groupBy(companies.status),
      this.db
        .select({ reason: companies.skipReason, count: count() })
        .from(companies)
        .where(isNotNull(companies.skipReason))
        .groupBy(companies.skipReason),
      this.db.select({ tier: founderEmails.tier, count: count() }).from(founderEmails).groupBy(founderEmails.tier),
      this.db.select().from(scrapeRuns).orderBy(desc(scrapeRuns.startedAt)).limit(10),
      this.db.select().from(events).orderBy(desc(events.ts)).limit(20),
    ]);

    return {
      totalsByStatus: totalsByStatus.map((row) => ({ status: row.status, count: Number(row.count) })),
      skipReasons: skipReasons.map((row) => ({ reason: String(row.reason), count: Number(row.count) })),
      emailsByTier: emailsByTier.map((row) => ({ tier: row.tier, count: Number(row.count) })),
      recentRuns: recentRuns.map((run) => ({
        id: run.id,
        source: run.source,
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
        itemsFound: run.itemsFound,
        itemsNew: run.itemsNew,
        error: run.error,
      })),
      recentEvents: recentEvents.map((event) => ({
        id: event.id,
        ts: event.ts.toISOString(),
        level: event.level,
        kind: event.kind,
        companyId: event.companyId,
        detail: event.detail ?? null,
      })),
    };
  }
}
