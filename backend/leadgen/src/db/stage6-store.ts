// Drizzle implementation of the Stage 6 store (resolve-domain + enrich-company).

import { eq, sql } from "drizzle-orm";
import { getDomain } from "tldts";
import type { Db } from "./client.js";
import {
  companies,
  companyTraces,
  domainPatterns,
  events,
  founderEmails,
  founders,
  siteEmails,
} from "./schema.js";
import type {
  CompanyPatch,
  DomainPatternInput,
  FounderInput,
  SiteEmailInput,
  Stage6Company,
  Stage6EventInput,
  Stage6Store,
  TraceInput,
} from "../lib/stage6/store.js";

export class DrizzleStage6Store implements Stage6Store {
  constructor(private readonly db: Db["db"]) {}

  async getCompany(id: string): Promise<Stage6Company | null> {
    const rows = await this.db.select().from(companies).where(eq(companies.id, id)).limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      domain: row.domain,
      registrableDomain: row.registrableDomain,
      linkedinUrl: row.linkedinUrl,
      round: row.round,
      sourceUrl: row.sourceUrl,
      status: row.status,
      skipReason: row.skipReason,
      failureReason: row.failureReason,
    };
  }

  async updateCompany(id: string, patch: CompanyPatch): Promise<void> {
    const set: Partial<typeof companies.$inferInsert> = {};
    if (patch.domain !== undefined) set.domain = patch.domain;
    if (patch.registrableDomain !== undefined) set.registrableDomain = patch.registrableDomain;
    if (patch.linkedinUrl !== undefined) set.linkedinUrl = patch.linkedinUrl;
    if (patch.description !== undefined) set.description = patch.description;
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.skipReason !== undefined) set.skipReason = patch.skipReason;
    if (patch.failureReason !== undefined) set.failureReason = patch.failureReason;
    if (Object.keys(set).length === 0) return;
    await this.db.update(companies).set(set).where(eq(companies.id, id));
  }

  async trace(input: TraceInput): Promise<void> {
    await this.db.insert(companyTraces).values({
      companyId: input.companyId,
      step: input.step,
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      outcome: input.outcome,
      detail: input.detail ?? null,
      tokensIn: input.tokensIn ?? null,
      tokensOut: input.tokensOut ?? null,
      costUsd: input.costUsd === undefined || input.costUsd === null ? null : input.costUsd.toFixed(6),
    });
  }

  async recordEvent(input: Stage6EventInput): Promise<void> {
    await this.db.insert(events).values({
      level: input.level,
      kind: input.kind,
      companyId: input.companyId ?? null,
      detail: input.detail ?? null,
    });
  }

  async upsertSiteEmail(input: SiteEmailInput): Promise<void> {
    await this.db
      .insert(siteEmails)
      .values({
        companyId: input.companyId,
        email: input.email,
        kind: input.kind,
        sourceUrl: input.sourceUrl ?? null,
      })
      .onConflictDoUpdate({
        target: [siteEmails.companyId, siteEmails.email],
        set: { kind: input.kind, sourceUrl: input.sourceUrl ?? null },
      });
  }

  async upsertDomainPattern(input: DomainPatternInput): Promise<void> {
    await this.db
      .insert(domainPatterns)
      .values({
        domain: input.domain,
        pattern: input.pattern,
        evidenceCount: input.evidenceCount,
      })
      .onConflictDoUpdate({
        target: domainPatterns.domain,
        set: {
          pattern: input.pattern,
          evidenceCount: sql`${domainPatterns.evidenceCount} + ${input.evidenceCount}`,
          updatedAt: new Date(),
        },
      });
  }

  async upsertFounder(input: FounderInput): Promise<{ id: string; created: boolean }> {
    const rows = await this.db
      .insert(founders)
      .values({
        companyId: input.companyId,
        firstName: input.firstName,
        lastName: input.lastName,
        title: input.title ?? null,
        evidenceUrl: input.evidenceUrl,
        evidenceSnippet: input.evidenceSnippet,
      })
      .onConflictDoUpdate({
        target: [founders.companyId, founders.firstName, founders.lastName],
        set: {
          title: input.title ?? null,
          evidenceUrl: input.evidenceUrl,
          evidenceSnippet: input.evidenceSnippet,
        },
      })
      .returning({ id: founders.id, inserted: sql<boolean>`xmax = 0` });
    const row = rows[0];
    if (!row) throw new Error("founders upsert returned no row");
    return { id: row.id, created: Boolean(row.inserted) };
  }

  // --- ContactCompanyStore (stage 8) --------------------------------------

  async getCompanyByDomain(domain: string): Promise<{ id: string; name: string } | null> {
    const registrable = getDomain(domain) ?? domain;
    const rows = await this.db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .where(eq(companies.registrableDomain, registrable))
      .limit(1);
    return rows[0] ?? null;
  }

  async getFounderEmailsForDomain(
    domain: string,
  ): Promise<Array<{ email: string; tier: "site_founder" | "site_pattern" | "generic" | "guess"; status: string }>> {
    const rows = await this.db
      .select({ email: founderEmails.email, tier: founderEmails.tier, status: founderEmails.status })
      .from(founderEmails)
      .where(eq(founderEmails.domain, domain));
    return rows;
  }

  async getFoundersForCompany(
    companyId: string,
  ): Promise<Array<{ firstName: string; lastName: string }>> {
    return this.db
      .select({ firstName: founders.firstName, lastName: founders.lastName })
      .from(founders)
      .where(eq(founders.companyId, companyId));
  }

  async updateCompanyStatus(companyId: string, status: "enriched" | "needs_contact"): Promise<void> {
    await this.db.update(companies).set({ status }).where(eq(companies.id, companyId));
  }
}
