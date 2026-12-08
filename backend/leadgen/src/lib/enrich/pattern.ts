// Infers the domain's address format from personal/founder mailboxes.

import { formatForEmail, isEmailAtDomain, type PatternFormat } from "../email/patterns.js";

export interface PatternEvidence {
  format: PatternFormat;
  evidence: number;
}

/**
 * Counts which format explains the most personal addresses: first via known
 * founder names, then via the local part's shape.
 *
 * With `domain`, only addresses at that domain (or a subdomain) count: an
 * article's or a vendor's address must not set the company's pattern.
 */
export function inferSitePattern(
  emails: string[],
  founders: Array<{ firstName: string; lastName: string }>,
  domain?: string,
): PatternEvidence | null {
  const counts = new Map<PatternFormat, number>();
  const bump = (format: PatternFormat) => counts.set(format, (counts.get(format) ?? 0) + 1);
  const usable = domain ? emails.filter((email) => isEmailAtDomain(email, domain)) : emails;

  for (const email of usable) {
    let matched = false;
    for (const founder of founders) {
      const format = formatForEmail(email, founder.firstName, founder.lastName);
      if (format) {
        bump(format);
        matched = true;
      }
    }
    if (matched) continue;

    const local = email.split("@")[0] ?? "";
    if (local.includes(".")) bump("first.last");
    else if (local.includes("_")) bump("first_last");
    else if (local.includes("-")) bump("first-last");
    else if (/^[a-z]+$/.test(local)) bump("first");
  }

  let best: PatternEvidence | null = null;
  for (const [format, evidence] of counts) {
    if (!best || evidence > best.evidence) best = { format, evidence };
  }
  return best;
}
