// Persistence boundary for the email finder. The drizzle implementation lives
// in src/db/email-guess-store.ts; tests use an in-memory one.

import type { DomainPatternKnowledge } from "./tiers.js";
import type { EmailTier } from "./types.js";

export type EmailGuessStatus = "pending" | "verifying" | "completed" | "failed" | "suppressed";

export type EmailStatus =
  | "valid"
  | "invalid"
  | "catch_all"
  | "unknown"
  | "risky"
  | "greylisted";

/** Ladder snapshot kept on the request row (see db/schema.ts StoredCandidate). */
export interface StoredCandidate {
  email: string;
  tier: EmailTier;
  confidence: number;
  flagged: boolean;
  pattern?: string;
  source?: string;
  suppressed?: boolean;
}

export interface StoredRequest {
  id: string;
  firstName: string;
  lastName: string;
  domain: string;
  status: EmailGuessStatus;
  needsContact: boolean;
  bestEmail: string | null;
  bestTier: EmailTier | null;
  bestConfidence: number | null;
  candidates: StoredCandidate[];
  createdAt: Date;
  expiresAt: Date;
}

/** Everything stage 1/2 discovery already knows about a domain and its company. */
export interface DomainContext {
  companyId: string | null;
  founders: Array<{ id: string; firstName: string; lastName: string; title: string | null }>;
  /** site_emails rows of kind "founder". */
  founderAddresses: string[];
  /** Every address seen on the site (pattern evidence). */
  siteAddresses: string[];
  domainPattern: DomainPatternKnowledge | null;
}

export interface FounderEmailRecord {
  email: string;
  tier: EmailTier;
  status: EmailStatus;
  confidence: number;
  pattern: string | null;
  verifiedBy: string | null;
  verifiedAt: Date | null;
}

export interface CreateRequestInput {
  firstName: string;
  lastName: string;
  domain: string;
  status?: EmailGuessStatus;
  needsContact: boolean;
  bestEmail: string | null;
  bestTier: EmailTier | null;
  bestConfidence: number | null;
  candidates: StoredCandidate[];
  expiresAt: Date;
}

export interface RequestPatch {
  status?: EmailGuessStatus;
  needsContact?: boolean;
  bestEmail?: string | null;
  bestTier?: EmailTier | null;
  bestConfidence?: number | null;
  error?: string | null;
}

export interface UpsertEmailInput {
  founderId?: string | null;
  firstName: string;
  lastName: string;
  domain: string;
  email: string;
  tier: EmailTier;
  status: EmailStatus;
  confidence: number;
  pattern?: string | null;
  verifiedBy?: string | null;
  verifiedAt?: Date | null;
  sourceUrl?: string | null;
}

export interface DomainPatternPatch {
  pattern?: string | null;
  evidenceIncrement?: number;
  catchAll?: boolean;
  mxProvider?: string | null;
}

export interface EmailGuessStore {
  /** Newest non-expired, non-failed request for the same name/domain. */
  findCachedRequest(
    firstName: string,
    lastName: string,
    domain: string,
  ): Promise<StoredRequest | null>;
  getRequest(id: string): Promise<StoredRequest | null>;
  createRequest(input: CreateRequestInput): Promise<StoredRequest>;
  updateRequest(id: string, patch: RequestPatch): Promise<void>;
  loadDomainContext(domain: string): Promise<DomainContext>;
  isSuppressed(value: string): Promise<boolean>;
  getEmails(emails: string[]): Promise<FounderEmailRecord[]>;
  upsertEmail(input: UpsertEmailInput): Promise<void>;
  updateDomainPattern(domain: string, patch: DomainPatternPatch): Promise<void>;
  /** After a catch-all is detected, previously "valid" addresses are not valid. */
  downgradeCatchAll(domain: string): Promise<void>;
  /** companies.status = needs_contact when only generic/guess rungs remain. */
  markCompanyNeedsContact(domain: string): Promise<void>;
}
