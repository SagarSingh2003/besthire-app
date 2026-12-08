/** Pure rules for reading leadgen records. No DB import, so they stay testable. */

export interface LeadgenEmail {
  address: string;
  tier: string; // site_founder | site_pattern | generic | guess
  status: string; // valid | invalid | catch_all | unknown | risky | greylisted
  confidence: number;
}

/** Accepted tiers for outreach: a real founder mailbox, not a guess. */
const USABLE_TIERS = new Set(["site_founder", "site_pattern"]);

/** "https://www.Acme.com/team" -> "acme.com". */
export function normalizeCompanyDomain(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim().toLowerCase();
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.replace(/^[^/]*@/, "");
  value = value.split("/")[0] ?? "";
  value = value.replace(/:\d+$/, "").replace(/^www\./, "").replace(/\.$/, "");
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(value) ? value : null;
}

export function isUsableEmail(email: LeadgenEmail | null): boolean {
  return Boolean(email && USABLE_TIERS.has(email.tier) && email.status !== "invalid");
}
