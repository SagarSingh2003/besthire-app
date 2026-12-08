// In-memory Stage6Store for resolve/enrich tests.

import type {
  CompanyPatch,
  DomainPatternInput,
  FounderInput,
  SiteEmailInput,
  Stage6Company,
  Stage6EventInput,
  Stage6Store,
  TraceInput,
} from "../../src/lib/stage6/store.js";

export class MemoryStage6Store implements Stage6Store {
  companies = new Map<string, Stage6Company>();
  traces: TraceInput[] = [];
  events: Stage6EventInput[] = [];
  siteEmails: SiteEmailInput[] = [];
  patterns: DomainPatternInput[] = [];
  founders: FounderInput[] = [];

  async getCompany(id: string): Promise<Stage6Company | null> {
    return this.companies.get(id) ?? null;
  }

  async updateCompany(id: string, patch: CompanyPatch): Promise<void> {
    const current = this.companies.get(id);
    if (!current) return;
    const next: Stage6Company = { ...current };
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) (next as unknown as Record<string, unknown>)[key] = value;
    }
    this.companies.set(id, next);
  }

  async trace(input: TraceInput): Promise<void> {
    this.traces.push(input);
  }

  async recordEvent(input: Stage6EventInput): Promise<void> {
    this.events.push(input);
  }

  async upsertSiteEmail(input: SiteEmailInput): Promise<void> {
    const index = this.siteEmails.findIndex(
      (entry) => entry.companyId === input.companyId && entry.email === input.email,
    );
    if (index >= 0) this.siteEmails[index] = input;
    else this.siteEmails.push(input);
  }

  async upsertDomainPattern(input: DomainPatternInput): Promise<void> {
    this.patterns.push(input);
  }

  async upsertFounder(input: FounderInput): Promise<{ id: string; created: boolean }> {
    this.founders.push(input);
    return { id: `founder-${this.founders.length}`, created: true };
  }

  steps(): string[] {
    return this.traces.map((trace) => trace.step);
  }
}
