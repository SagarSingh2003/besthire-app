/**
 * Read-only bridge to the leadgen service's data.
 *
 * leadgen runs against the same Postgres instance in the `leadgen` schema
 * (see ~/besthire/leadgen), so BestHire reads it directly instead of putting a
 * service API key in the browser. Every failure - schema not migrated, DB
 * down, older shape - returns null: outreach simply stays unavailable.
 */

import { isUsableEmail, normalizeCompanyDomain, type LeadgenEmail } from "./leadgen-rules";
import { prisma } from "./prisma";

export type { LeadgenEmail } from "./leadgen-rules";

export interface LeadgenFounder {
  name: string;
  title: string | null;
}

export interface LeadgenContact {
  companyId: string;
  companyName: string;
  domain: string | null;
  linkedinUrl: string | null;
  founders: LeadgenFounder[];
  /** Best usable address, or null when only a generic/guess mailbox exists. */
  email: LeadgenEmail | null;
}

interface CompanyRow {
  id: string;
  name: string;
  domain: string | null;
  registrable_domain: string | null;
  linkedin_url: string | null;
}

interface FounderRow {
  first_name: string;
  last_name: string;
  title: string | null;
}

interface EmailRow {
  email: string;
  tier: string;
  status: string;
  confidence: string | number;
}

/**
 * The leadgen record for a company, matched by domain first and normalized
 * company name second. Returns null when nothing matches or leadgen is absent.
 */
export async function findLeadgenContact(input: {
  domain?: string | null;
  companyName: string;
}): Promise<LeadgenContact | null> {
  const domain = normalizeCompanyDomain(input.domain);
  // Must mirror leadgen's normalizeCompanyName (leadgen/src/db/discover-store.ts):
  // runs of non-alphanumerics become a single space, then trim. Otherwise
  // "Hesper AI" normalizes to "hesperai" here but is stored as "hesper ai".
  const normalizedName = input.companyName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!domain && !normalizedName) return null;

  try {
    const companies = await prisma.$queryRaw<CompanyRow[]>`
      SELECT c.id, c.name, c.domain, c.registrable_domain, c.linkedin_url
      FROM leadgen.companies c
      WHERE (${domain}::text IS NOT NULL
             AND (c.registrable_domain = ${domain} OR c.domain = ${domain}))
         OR c.normalized_name = ${normalizedName}
      ORDER BY CASE
        WHEN ${domain}::text IS NOT NULL AND c.registrable_domain = ${domain} THEN 0
        WHEN ${domain}::text IS NOT NULL AND c.domain = ${domain} THEN 1
        ELSE 2
      END
      LIMIT 1
    `;
    const company = companies[0];
    if (!company) return null;

    const lookupDomain = domain ?? normalizeCompanyDomain(company.domain);
    const [founders, emails] = await Promise.all([
      prisma.$queryRaw<FounderRow[]>`
        SELECT first_name, last_name, title
        FROM leadgen.founders
        WHERE company_id = ${company.id}::uuid
        ORDER BY created_at ASC
        LIMIT 10
      `,
      lookupDomain
        ? prisma.$queryRaw<EmailRow[]>`
            SELECT email, tier::text AS tier, status::text AS status, confidence
            FROM leadgen.founder_emails
            WHERE domain = ${lookupDomain}
              AND status <> 'invalid'
            ORDER BY CASE tier
              WHEN 'site_founder' THEN 0
              WHEN 'site_pattern' THEN 1
              WHEN 'generic' THEN 2
              ELSE 3
            END,
            CASE status
              WHEN 'valid' THEN 0
              WHEN 'catch_all' THEN 1
              WHEN 'unknown' THEN 2
              ELSE 3
            END,
            confidence DESC
            LIMIT 1
          `
        : Promise.resolve([] as EmailRow[]),
    ]);

    const best = emails[0];
    const email: LeadgenEmail | null = best
      ? {
          address: best.email,
          tier: best.tier,
          status: best.status,
          confidence: Number(best.confidence),
        }
      : null;

    return {
      companyId: company.id,
      companyName: company.name,
      domain: lookupDomain,
      linkedinUrl: company.linkedin_url,
      founders: founders.map((founder) => ({
        name: [founder.first_name, founder.last_name].filter(Boolean).join(" "),
        title: founder.title,
      })),
      email: isUsableEmail(email) ? email : null,
    };
  } catch {
    // leadgen schema missing or unreachable: the outreach block is unavailable.
    return null;
  }
}
