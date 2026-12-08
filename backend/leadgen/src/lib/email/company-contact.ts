// Turns verification results into the company's contact status:
// enriched when a verified founder address exists at site_founder/site_pattern,
// otherwise needs_contact (the founders are listed in the event/log).

import type { EmailTier } from "./types.js";

export interface ContactEmailRecord {
  email: string;
  tier: EmailTier;
  status: string;
}

export interface ContactCompanyStore {
  getCompanyByDomain(domain: string): Promise<{ id: string; name: string } | null>;
  getFounderEmailsForDomain(domain: string): Promise<ContactEmailRecord[]>;
  getFoundersForCompany(
    companyId: string,
  ): Promise<Array<{ firstName: string; lastName: string }>>;
  updateCompanyStatus(companyId: string, status: "enriched" | "needs_contact"): Promise<void>;
  recordEvent?(input: {
    level: string;
    kind: string;
    companyId?: string | null;
    detail?: Record<string, unknown> | null;
  }): Promise<void>;
}

/** Tiers good enough to consider the company contactable. */
export const CONTACTABLE_TIERS: EmailTier[] = ["site_founder", "site_pattern"];

export interface ContactOutcome {
  status: "enriched" | "needs_contact";
  companyId: string | null;
  founders: string[];
  verifiedEmail: string | null;
}

export async function finalizeCompanyContact(
  store: ContactCompanyStore,
  domain: string,
): Promise<ContactOutcome> {
  const company = await store.getCompanyByDomain(domain);
  if (!company) {
    return { status: "needs_contact", companyId: null, founders: [], verifiedEmail: null };
  }

  const emails = await store.getFounderEmailsForDomain(domain);
  const verified =
    emails.find(
      (email) => email.status === "valid" && CONTACTABLE_TIERS.includes(email.tier),
    ) ?? null;
  const founders = await store.getFoundersForCompany(company.id);
  const founderNames = founders.map((founder) =>
    `${founder.firstName} ${founder.lastName}`.trim(),
  );
  const status = verified ? "enriched" : "needs_contact";

  await store.updateCompanyStatus(company.id, status);
  await store.recordEvent?.({
    level: "info",
    kind: "contact_status",
    companyId: company.id,
    detail: {
      company: company.name,
      domain,
      status,
      founders: founderNames,
      verifiedEmail: verified?.email ?? null,
    },
  });

  return {
    status,
    companyId: company.id,
    founders: founderNames,
    verifiedEmail: verified?.email ?? null,
  };
}
