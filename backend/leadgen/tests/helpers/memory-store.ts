// In-memory EmailGuessStore for API/service tests (no database needed).

import type {
  CreateRequestInput,
  DomainContext,
  DomainPatternPatch,
  EmailGuessStore,
  FounderEmailRecord,
  RequestPatch,
  StoredRequest,
  UpsertEmailInput,
} from "../../src/lib/email/store.js";

interface PatternRow {
  pattern: string | null;
  evidenceCount: number;
  catchAll: boolean;
  mxProvider: string | null;
}

export class MemoryEmailGuessStore implements EmailGuessStore {
  readonly requests = new Map<string, StoredRequest>();
  readonly emails = new Map<string, FounderEmailRecord>();
  readonly suppressed = new Set<string>();
  readonly contexts = new Map<string, DomainContext>();
  readonly patterns = new Map<string, PatternRow>();
  readonly needsContactDomains = new Set<string>();
  private sequence = 0;

  contextFor(domain: string): DomainContext {
    return (
      this.contexts.get(domain) ?? {
        companyId: null,
        founders: [],
        founderAddresses: [],
        siteAddresses: [],
        domainPattern: null,
      }
    );
  }

  async findCachedRequest(
    firstName: string,
    lastName: string,
    domain: string,
  ): Promise<StoredRequest | null> {
    const now = Date.now();
    const matches = [...this.requests.values()]
      .filter(
        (r) =>
          r.firstName === firstName &&
          r.lastName === lastName &&
          r.domain === domain &&
          r.expiresAt.getTime() > now &&
          r.status !== "failed",
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return matches[0] ?? null;
  }

  async getRequest(id: string): Promise<StoredRequest | null> {
    return this.requests.get(id) ?? null;
  }

  async createRequest(input: CreateRequestInput): Promise<StoredRequest> {
    this.sequence += 1;
    const request: StoredRequest = {
      id: `00000000-0000-4000-8000-${String(this.sequence).padStart(12, "0")}`,
      firstName: input.firstName,
      lastName: input.lastName,
      domain: input.domain,
      status: input.status ?? "pending",
      needsContact: input.needsContact,
      bestEmail: input.bestEmail,
      bestTier: input.bestTier,
      bestConfidence: input.bestConfidence,
      candidates: input.candidates,
      createdAt: new Date(),
      expiresAt: input.expiresAt,
    };
    this.requests.set(request.id, request);
    return request;
  }

  async updateRequest(id: string, patch: RequestPatch): Promise<void> {
    const existing = this.requests.get(id);
    if (!existing) return;
    this.requests.set(id, { ...existing, ...patch });
  }

  async loadDomainContext(domain: string): Promise<DomainContext> {
    return this.contextFor(domain);
  }

  async isSuppressed(value: string): Promise<boolean> {
    return this.suppressed.has(value);
  }

  async getEmails(emails: string[]): Promise<FounderEmailRecord[]> {
    return emails
      .map((email) => this.emails.get(email))
      .filter((record): record is FounderEmailRecord => Boolean(record));
  }

  async upsertEmail(input: UpsertEmailInput): Promise<void> {
    this.emails.set(input.email, {
      email: input.email,
      tier: input.tier,
      status: input.status,
      confidence: input.confidence,
      pattern: input.pattern ?? null,
      verifiedBy: input.verifiedBy ?? null,
      verifiedAt: input.verifiedAt ?? null,
    });
  }

  async updateDomainPattern(domain: string, patch: DomainPatternPatch): Promise<void> {
    const row =
      this.patterns.get(domain) ??
      ({ pattern: null, evidenceCount: 0, catchAll: false, mxProvider: null } satisfies PatternRow);
    if (patch.pattern) row.pattern = patch.pattern;
    if (patch.evidenceIncrement) row.evidenceCount += patch.evidenceIncrement;
    if (patch.catchAll !== undefined) row.catchAll = patch.catchAll;
    if (patch.mxProvider) row.mxProvider = patch.mxProvider;
    this.patterns.set(domain, row);
  }

  async downgradeCatchAll(domain: string): Promise<void> {
    for (const [email, record] of this.emails) {
      if (record.status === "valid" && email.endsWith(`@${domain}`)) {
        this.emails.set(email, { ...record, status: "catch_all" });
      }
    }
  }

  async markCompanyNeedsContact(domain: string): Promise<void> {
    this.needsContactDomains.add(domain);
  }
}
