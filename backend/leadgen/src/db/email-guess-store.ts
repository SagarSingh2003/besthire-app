// Drizzle-backed implementation of the email finder's persistence boundary.

import { and, desc, eq, gt, inArray, notInArray } from "drizzle-orm";
import { getDomain } from "tldts";
import type { Db } from "./client.js";
import {
  companies,
  domainPatterns,
  emailGuessRequests,
  founderEmails,
  founders,
  siteEmails,
  suppressionList,
} from "./schema.js";
import type {
  CreateRequestInput,
  DomainContext,
  DomainPatternPatch,
  EmailGuessStore,
  FounderEmailRecord,
  RequestPatch,
  StoredRequest,
  UpsertEmailInput,
} from "../lib/email/store.js";

type RequestRow = typeof emailGuessRequests.$inferSelect;

function toStoredRequest(row: RequestRow): StoredRequest {
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    domain: row.domain,
    status: row.status,
    needsContact: row.needsContact,
    bestEmail: row.bestEmail,
    bestTier: row.bestTier,
    bestConfidence: row.bestConfidence === null ? null : Number(row.bestConfidence),
    candidates: row.candidates,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}

export class DrizzleEmailGuessStore implements EmailGuessStore {
  constructor(private readonly db: Db["db"]) {}

  async findCachedRequest(
    firstName: string,
    lastName: string,
    domain: string,
  ): Promise<StoredRequest | null> {
    const rows = await this.db
      .select()
      .from(emailGuessRequests)
      .where(
        and(
          eq(emailGuessRequests.firstName, firstName),
          eq(emailGuessRequests.lastName, lastName),
          eq(emailGuessRequests.domain, domain),
          gt(emailGuessRequests.expiresAt, new Date()),
          notInArray(emailGuessRequests.status, ["failed"]),
        ),
      )
      .orderBy(desc(emailGuessRequests.createdAt))
      .limit(1);
    const row = rows[0];
    return row ? toStoredRequest(row) : null;
  }

  async getRequest(id: string): Promise<StoredRequest | null> {
    const rows = await this.db
      .select()
      .from(emailGuessRequests)
      .where(eq(emailGuessRequests.id, id))
      .limit(1);
    const row = rows[0];
    return row ? toStoredRequest(row) : null;
  }

  async createRequest(input: CreateRequestInput): Promise<StoredRequest> {
    const rows = await this.db
      .insert(emailGuessRequests)
      .values({
        firstName: input.firstName,
        lastName: input.lastName,
        domain: input.domain,
        status: input.status ?? "pending",
        needsContact: input.needsContact,
        bestEmail: input.bestEmail,
        bestTier: input.bestTier,
        bestConfidence: input.bestConfidence === null ? null : input.bestConfidence.toFixed(2),
        candidates: input.candidates,
        expiresAt: input.expiresAt,
      })
      .returning();
    const row = rows[0];
    if (!row) throw new Error("email_guess_requests insert returned no row");
    return toStoredRequest(row);
  }

  async updateRequest(id: string, patch: RequestPatch): Promise<void> {
    const set: Partial<typeof emailGuessRequests.$inferInsert> = {};
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.needsContact !== undefined) set.needsContact = patch.needsContact;
    if (patch.bestEmail !== undefined) set.bestEmail = patch.bestEmail;
    if (patch.bestTier !== undefined) set.bestTier = patch.bestTier;
    if (patch.bestConfidence !== undefined) {
      set.bestConfidence = patch.bestConfidence === null ? null : patch.bestConfidence.toFixed(2);
    }
    if (patch.error !== undefined) set.error = patch.error;
    if (Object.keys(set).length === 0) return;
    await this.db.update(emailGuessRequests).set(set).where(eq(emailGuessRequests.id, id));
  }

  async loadDomainContext(domain: string): Promise<DomainContext> {
    const registrable = getDomain(domain) ?? domain;
    const companyRows = await this.db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.registrableDomain, registrable))
      .limit(1);
    const companyId = companyRows[0]?.id ?? null;

    const [founderRows, siteRows, patternRows] = await Promise.all([
      companyId
        ? this.db.select().from(founders).where(eq(founders.companyId, companyId))
        : Promise.resolve([]),
      companyId
        ? this.db.select().from(siteEmails).where(eq(siteEmails.companyId, companyId))
        : Promise.resolve([]),
      this.db.select().from(domainPatterns).where(eq(domainPatterns.domain, domain)).limit(1),
    ]);

    const pattern = patternRows[0];
    return {
      companyId,
      founders: founderRows.map((f) => ({
        id: f.id,
        firstName: f.firstName,
        lastName: f.lastName,
        title: f.title,
      })),
      founderAddresses: siteRows.filter((s) => s.kind === "founder").map((s) => s.email),
      siteAddresses: siteRows.map((s) => s.email),
      domainPattern: pattern
        ? {
            pattern: pattern.pattern,
            evidenceCount: pattern.evidenceCount,
            catchAll: pattern.catchAll,
            mxProvider: pattern.mxProvider,
          }
        : null,
    };
  }

  async isSuppressed(value: string): Promise<boolean> {
    const rows = await this.db
      .select({ value: suppressionList.value })
      .from(suppressionList)
      .where(eq(suppressionList.value, value))
      .limit(1);
    return rows.length > 0;
  }

  async getEmails(emails: string[]): Promise<FounderEmailRecord[]> {
    if (emails.length === 0) return [];
    const rows = await this.db
      .select()
      .from(founderEmails)
      .where(inArray(founderEmails.email, emails));
    return rows.map((r) => ({
      email: r.email,
      tier: r.tier,
      status: r.status,
      confidence: Number(r.confidence),
      pattern: r.pattern,
      verifiedBy: r.verifiedBy,
      verifiedAt: r.verifiedAt,
    }));
  }

  async upsertEmail(input: UpsertEmailInput): Promise<void> {
    const shared = {
      firstName: input.firstName,
      lastName: input.lastName,
      domain: input.domain,
      tier: input.tier,
      status: input.status,
      confidence: input.confidence.toFixed(2),
      pattern: input.pattern ?? null,
      verifiedBy: input.verifiedBy ?? null,
      verifiedAt: input.verifiedAt ?? null,
      sourceUrl: input.sourceUrl ?? null,
    };
    await this.db
      .insert(founderEmails)
      .values({
        ...shared,
        email: input.email,
        founderId: input.founderId ?? null,
      })
      .onConflictDoUpdate({
        target: founderEmails.email,
        set: {
          ...shared,
          ...(input.founderId ? { founderId: input.founderId } : {}),
        },
      });
  }

  async updateDomainPattern(domain: string, patch: DomainPatternPatch): Promise<void> {
    const rows = await this.db
      .select()
      .from(domainPatterns)
      .where(eq(domainPatterns.domain, domain))
      .limit(1);
    const existing = rows[0];

    if (!existing) {
      if (!patch.pattern && !patch.mxProvider && patch.catchAll === undefined) return;
      await this.db
        .insert(domainPatterns)
        .values({
          domain,
          pattern: patch.pattern ?? null,
          evidenceCount: patch.evidenceIncrement ?? (patch.pattern ? 1 : 0),
          catchAll: patch.catchAll ?? false,
          mxProvider: patch.mxProvider ?? null,
        })
        .onConflictDoNothing();
      return;
    }

    const set: Partial<typeof domainPatterns.$inferInsert> = {};
    if (patch.pattern) set.pattern = patch.pattern;
    if (patch.evidenceIncrement) set.evidenceCount = existing.evidenceCount + patch.evidenceIncrement;
    if (patch.catchAll !== undefined) set.catchAll = patch.catchAll;
    if (patch.mxProvider) set.mxProvider = patch.mxProvider;
    if (Object.keys(set).length === 0) return;
    await this.db.update(domainPatterns).set(set).where(eq(domainPatterns.domain, domain));
  }

  async downgradeCatchAll(domain: string): Promise<void> {
    await this.db
      .update(founderEmails)
      .set({ status: "catch_all" })
      .where(and(eq(founderEmails.domain, domain), eq(founderEmails.status, "valid")));
  }

  async markCompanyNeedsContact(domain: string): Promise<void> {
    const registrable = getDomain(domain) ?? domain;
    await this.db
      .update(companies)
      .set({ status: "needs_contact" })
      .where(eq(companies.registrableDomain, registrable));
  }
}
