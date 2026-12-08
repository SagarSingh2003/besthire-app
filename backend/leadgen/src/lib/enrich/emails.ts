// Email harvesting and classification for site pages.

import { isSupportAddress, nameToken } from "../email/patterns.js";
import type { SiteEmailInput } from "../stage6/store.js";

export type SiteEmailKind = SiteEmailInput["kind"];

const EMAIL_REGEX = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

// Local parts that are role mailboxes, never a person.
const GENERIC_LOCALS = new Set([
  "hello",
  "hi",
  "info",
  "contact",
  "team",
  "sales",
  "press",
  "media",
  "jobs",
  "job",
  "careers",
  "career",
  "hr",
  "people",
  "admin",
  "office",
  "billing",
  "marketing",
  "partnerships",
  "investors",
  "investor",
  "privacy",
  "legal",
  "security",
  "noreply",
  "no-reply",
  "newsletter",
  "enquiries",
  "inquiries",
  "mail",
  "founders",
]);

const GENERIC_PREFIX =
  /^(no-?reply|newsletter|press|jobs?|careers?|sales|billing|hello|hi|info|contact|team|admin|office)[+._-]/;

// Role mailboxes that are not a person even when they carry a prefix or
// suffix (refunds@, loansupport@, payments@, grievance@, ...). Short ones
// only count as the whole local part.
const ROLE_WORDS = [
  "support",
  "refund",
  "billing",
  "invoice",
  "payment",
  "customer",
  "complaint",
  "grievance",
  "compliance",
  "privacy",
  "legal",
  "abuse",
  "security",
  "noreply",
  "no-reply",
  "donotreply",
  "postmaster",
  "webmaster",
  "careers",
  "feedback",
  "enquir",
  "inquir",
  "nodal",
  "press",
  "marketing",
];
const ROLE_EXACT = new Set([
  "help",
  "sales",
  "admin",
  "media",
  "pr",
  "jobs",
  "hr",
  "care",
  "ops",
  "kyc",
  "accounts",
  "bd",
]);

/** A role/team mailbox that is not a person's address. */
export function isRoleMailbox(local: string): boolean {
  const value = local.toLowerCase();
  if (GENERIC_LOCALS.has(value) || ROLE_EXACT.has(value) || GENERIC_PREFIX.test(value)) {
    return true;
  }
  return ROLE_WORDS.some((word) => value.includes(word));
}

/** Unique, lowercased addresses; asset filenames and placeholders dropped. */
export function extractEmails(content: string): string[] {
  const found = new Set<string>();
  for (const match of content.matchAll(EMAIL_REGEX)) {
    const email = match[0]
      .toLowerCase()
      .replace(/^mailto:/, "")
      .replace(/\.+$/, "");
    if (/\.(png|jpe?g|gif|webp|svg|css|js|woff2?|ttf|ico)$/i.test(email)) continue;
    if (/(^|@)(example|domain)\.(com|org|net)$/.test(email)) continue;
    if (email.startsWith("@") || email.endsWith("@")) continue;
    found.add(email);
  }
  return [...found];
}

/**
 * founder: matches a known founder's name; support: support/help mailbox;
 * generic: role mailbox; personal: everything else (a human's address).
 */
export function classifyAddress(
  email: string,
  founderNames: Array<{ firstName: string; lastName: string }> = [],
): SiteEmailKind {
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (isSupportAddress(email)) return "support";

  for (const founder of founderNames) {
    const first = nameToken(founder.firstName);
    const last = nameToken(founder.lastName);
    const tokens = [first, last].filter(Boolean);
    if (tokens.length > 0 && tokens.every((token) => local.includes(token))) return "founder";
  }

  if (isRoleMailbox(local)) return "generic";
  return "personal";
}

/** Addresses that can evidence the domain's own naming pattern. */
export function isPatternEvidence(kind: SiteEmailKind): boolean {
  return kind === "founder" || kind === "personal";
}
