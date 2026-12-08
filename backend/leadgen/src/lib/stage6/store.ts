// Shared persistence boundary for the resolve-domain and enrich-company
// workers. The drizzle implementation lives in src/db/stage6-store.ts.

export type CompanyStatus =
  | "new"
  | "domain_resolved"
  | "enriched"
  | "needs_contact"
  | "skipped"
  | "failed";

export type SkipReason =
  | "not_funding_news"
  | "wrong_page"
  | "not_software"
  | "too_large"
  | "no_domain";

export interface Stage6Company {
  id: string;
  name: string;
  domain: string | null;
  registrableDomain: string | null;
  linkedinUrl: string | null;
  round: string | null;
  sourceUrl: string;
  status: CompanyStatus;
  skipReason: SkipReason | null;
  failureReason: string | null;
}

export interface CompanyPatch {
  domain?: string | null;
  registrableDomain?: string | null;
  linkedinUrl?: string | null;
  description?: string | null;
  status?: CompanyStatus;
  skipReason?: SkipReason | null;
  failureReason?: string | null;
}

export interface TraceInput {
  companyId: string;
  step: string;
  startedAt: Date;
  endedAt: Date;
  outcome: string;
  detail?: Record<string, unknown> | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  costUsd?: number | null;
}

export interface Stage6EventInput {
  level: string;
  kind: string;
  companyId?: string | null;
  detail?: Record<string, unknown> | null;
}

export interface SiteEmailInput {
  companyId: string;
  email: string;
  kind: "founder" | "personal" | "generic" | "support";
  sourceUrl?: string | null;
}

export interface DomainPatternInput {
  domain: string;
  pattern: string;
  evidenceCount: number;
}

export interface FounderInput {
  companyId: string;
  firstName: string;
  lastName: string;
  title?: string | null;
  evidenceUrl: string;
  evidenceSnippet: string;
}

/** Implemented by DrizzleStage6Store and by in-memory test stores. */
export interface Stage6Store {
  getCompany(id: string): Promise<Stage6Company | null>;
  updateCompany(id: string, patch: CompanyPatch): Promise<void>;
  trace(input: TraceInput): Promise<void>;
  recordEvent(input: Stage6EventInput): Promise<void>;
  upsertSiteEmail(input: SiteEmailInput): Promise<void>;
  upsertDomainPattern(input: DomainPatternInput): Promise<void>;
  upsertFounder(input: FounderInput): Promise<{ id: string; created: boolean }>;
}
