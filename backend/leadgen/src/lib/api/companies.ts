// Read-only company API model. Suppression is applied before anything is returned.

import type { EmailTier } from "../email/types.js";
import type { CompanyStatus, SkipReason } from "../stage6/store.js";

export interface CompanyFounderView {
  id: string;
  firstName: string;
  lastName: string;
  title: string | null;
}

export interface CompanyEmailView {
  email: string;
  tier: EmailTier;
  status: string;
  confidence: number;
  founderId: string | null;
}

export interface CompanyRecord {
  id: string;
  name: string;
  domain: string | null;
  linkedinUrl: string | null;
  status: CompanyStatus;
  skipReason: SkipReason | null;
  createdAt: Date;
  founders: CompanyFounderView[];
  emails: CompanyEmailView[];
}

export interface CompanySearchQuery {
  status?: CompanyStatus;
  since?: Date;
  needsContact?: boolean;
  limit: number;
}

export interface CompanyReadStore {
  search(query: CompanySearchQuery): Promise<CompanyRecord[]>;
  byId(id: string): Promise<CompanyRecord | null>;
}

export interface SuppressionChecker {
  isSuppressed(value: string): Promise<boolean>;
}

export interface PublicCompany extends Omit<CompanyRecord, "emails"> {
  emails: CompanyEmailView[];
  /** Addresses hidden from the response because they are suppressed. */
  suppressedEmails: string[];
  needsContact: boolean;
}

async function isCompanySuppressed(
  suppression: SuppressionChecker,
  record: CompanyRecord,
): Promise<boolean> {
  if (!record.domain) return false;
  return suppression.isSuppressed(record.domain);
}

async function makePublic(
  suppression: SuppressionChecker,
  record: CompanyRecord,
): Promise<PublicCompany> {
  const visible: CompanyEmailView[] = [];
  const suppressedEmails: string[] = [];
  for (const email of record.emails) {
    const emailDomain = email.email.split("@")[1] ?? "";
    const suppressed =
      (await suppression.isSuppressed(email.email)) ||
      (emailDomain.length > 0 && (await suppression.isSuppressed(emailDomain)));
    if (suppressed) suppressedEmails.push(email.email);
    else visible.push(email);
  }
  return {
    ...record,
    emails: visible,
    suppressedEmails,
    needsContact: record.status === "needs_contact",
  };
}

export async function listCompanies(
  store: CompanyReadStore,
  suppression: SuppressionChecker,
  query: CompanySearchQuery,
): Promise<PublicCompany[]> {
  const records = await store.search(query);
  const out: PublicCompany[] = [];
  for (const record of records) {
    if (await isCompanySuppressed(suppression, record)) continue;
    out.push(await makePublic(suppression, record));
  }
  return out;
}

export async function getCompany(
  store: CompanyReadStore,
  suppression: SuppressionChecker,
  id: string,
): Promise<PublicCompany | null> {
  const record = await store.byId(id);
  if (!record) return null;
  if (await isCompanySuppressed(suppression, record)) return null;
  return makePublic(suppression, record);
}
