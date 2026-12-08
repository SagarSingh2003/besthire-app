// Drizzle implementations for the public read API + suppression list.

import { and, desc, eq, gte, inArray, ne } from "drizzle-orm";
import type { Db } from "./client.js";
import { companies, founderEmails, founders, suppressionList } from "./schema.js";
import type {
  CompanyReadStore,
  CompanyRecord,
  CompanySearchQuery,
} from "../lib/api/companies.js";
import type {
  SuppressionRecord,
  SuppressionStore,
} from "../lib/api/suppressions.js";

export class DrizzleCompanyReadStore implements CompanyReadStore {
  constructor(private readonly db: Db["db"]) {}

  private async hydrate(rows: Array<typeof companies.$inferSelect>): Promise<CompanyRecord[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const domains = [
      ...new Set(rows.map((row) => row.domain).filter((domain): domain is string => Boolean(domain))),
    ];
    const [founderRows, emailRows] = await Promise.all([
      this.db.select().from(founders).where(inArray(founders.companyId, ids)),
      domains.length > 0
        ? this.db.select().from(founderEmails).where(inArray(founderEmails.domain, domains))
        : Promise.resolve([]),
    ]);

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      domain: row.domain,
      linkedinUrl: row.linkedinUrl,
      status: row.status,
      skipReason: row.skipReason,
      createdAt: row.createdAt,
      founders: founderRows
        .filter((founder) => founder.companyId === row.id)
        .map((founder) => ({
          id: founder.id,
          firstName: founder.firstName,
          lastName: founder.lastName,
          title: founder.title,
        })),
      emails: emailRows
        .filter((email) => row.domain !== null && email.domain === row.domain)
        .map((email) => ({
          email: email.email,
          tier: email.tier,
          status: email.status,
          confidence: Number(email.confidence),
          founderId: email.founderId,
        })),
    }));
  }

  async search(query: CompanySearchQuery): Promise<CompanyRecord[]> {
    const conditions = [];
    if (query.status) conditions.push(eq(companies.status, query.status));
    if (query.since) conditions.push(gte(companies.createdAt, query.since));
    if (query.needsContact === true) conditions.push(eq(companies.status, "needs_contact"));
    if (query.needsContact === false) conditions.push(ne(companies.status, "needs_contact"));

    const rows = await this.db
      .select()
      .from(companies)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(companies.createdAt))
      .limit(query.limit);
    return this.hydrate(rows);
  }

  async byId(id: string): Promise<CompanyRecord | null> {
    const rows = await this.db.select().from(companies).where(eq(companies.id, id)).limit(1);
    const [record] = await this.hydrate(rows);
    return record ?? null;
  }
}

export class DrizzleSuppressionStore implements SuppressionStore {
  constructor(private readonly db: Db["db"]) {}

  async isSuppressed(value: string): Promise<boolean> {
    const rows = await this.db
      .select({ value: suppressionList.value })
      .from(suppressionList)
      .where(eq(suppressionList.value, value.toLowerCase()))
      .limit(1);
    return rows.length > 0;
  }

  async add(input: {
    value: string;
    kind: "email" | "domain";
    reason: string;
  }): Promise<SuppressionRecord> {
    const rows = await this.db
      .insert(suppressionList)
      .values({ value: input.value.toLowerCase(), kind: input.kind, reason: input.reason })
      .onConflictDoUpdate({
        target: suppressionList.value,
        set: { kind: input.kind, reason: input.reason },
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("suppression insert returned no row");
    return { value: row.value, kind: row.kind, reason: row.reason, createdAt: row.createdAt };
  }

  async list(limit: number): Promise<SuppressionRecord[]> {
    const rows = await this.db
      .select()
      .from(suppressionList)
      .orderBy(desc(suppressionList.createdAt))
      .limit(limit);
    return rows.map((row) => ({
      value: row.value,
      kind: row.kind,
      reason: row.reason,
      createdAt: row.createdAt,
    }));
  }

  async remove(value: string): Promise<boolean> {
    const rows = await this.db
      .delete(suppressionList)
      .where(eq(suppressionList.value, value.toLowerCase()))
      .returning({ value: suppressionList.value });
    return rows.length > 0;
  }
}
