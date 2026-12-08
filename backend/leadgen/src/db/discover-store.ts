// Drizzle implementation of the discover run's persistence.

import { desc, eq, isNull } from "drizzle-orm";
import { getDomain } from "tldts";
import type { Db } from "./client.js";
import { companies, events, scrapeRuns } from "./schema.js";
import type {
  DiscoverStore,
  EventInput,
  ScrapeRunInput,
  UpsertCompanyInput,
} from "../lib/discover/discover.js";

/** Lowercased, punctuation-free company name used as the pre-domain key. */
export function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export class DrizzleDiscoverStore implements DiscoverStore {
  constructor(private readonly db: Db["db"]) {}

  async lastRunAt(): Promise<Date | null> {
    const rows = await this.db
      .select({ startedAt: scrapeRuns.startedAt })
      .from(scrapeRuns)
      .where(isNull(scrapeRuns.error))
      .orderBy(desc(scrapeRuns.startedAt))
      .limit(1);
    return rows[0]?.startedAt ?? null;
  }

  async upsertCompany(input: UpsertCompanyInput): Promise<{ id: string; created: boolean }> {
    const normalizedName = normalizeCompanyName(input.name);
    const registrable = input.domain ? (getDomain(input.domain) ?? input.domain) : null;
    const details = {
      name: input.name,
      normalizedName,
      ...(input.round ? { round: input.round } : {}),
      ...(input.amountText ? { amountText: input.amountText } : {}),
      ...(input.announcedAt ? { announcedAt: input.announcedAt } : {}),
    };

    // Key by registrable domain when known, else by normalized name.
    const existing = registrable
      ? (
          await this.db
            .select()
            .from(companies)
            .where(eq(companies.registrableDomain, registrable))
            .limit(1)
        )[0]
      : (
          await this.db
            .select()
            .from(companies)
            .where(eq(companies.normalizedName, normalizedName))
            .limit(1)
        )[0];

    if (existing) {
      await this.db
        .update(companies)
        .set({
          ...details,
          ...(input.domain
            ? {
                domain: input.domain,
                registrableDomain: registrable,
                ...(existing.status === "new" ? { status: "domain_resolved" as const } : {}),
              }
            : {}),
        })
        .where(eq(companies.id, existing.id));
      return { id: existing.id, created: false };
    }

    const inserted = await this.db
      .insert(companies)
      .values({
        ...details,
        source: input.source,
        sourceUrl: input.sourceUrl,
        status: registrable ? "domain_resolved" : "new",
        ...(input.domain ? { domain: input.domain, registrableDomain: registrable } : {}),
      })
      .returning({ id: companies.id });
    const row = inserted[0];
    if (!row) throw new Error("companies insert returned no row");
    return { id: row.id, created: true };
  }

  async recordScrapeRun(run: ScrapeRunInput): Promise<void> {
    await this.db.insert(scrapeRuns).values({
      source: run.source,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      itemsFound: run.itemsFound,
      itemsNew: run.itemsNew,
      error: run.error ?? null,
    });
  }

  async recordEvent(event: EventInput): Promise<void> {
    await this.db.insert(events).values({
      level: event.level,
      kind: event.kind,
      companyId: event.companyId ?? null,
      detail: event.detail ?? null,
    });
  }
}
