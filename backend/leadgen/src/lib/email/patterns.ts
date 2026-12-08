// Address-format knowledge: which local-part shapes a domain uses, and which
// mailboxes must never be returned to the caller.

export type PatternFormat =
  | "first.last"
  | "first_last"
  | "first-last"
  | "firstlast"
  | "f.last"
  | "flast"
  | "firstl"
  | "first"
  | "last.first"
  | "last";

export const PATTERN_FORMATS: PatternFormat[] = [
  "first.last",
  "first",
  "f.last",
  "firstlast",
  "first_last",
  "first-last",
  "flast",
  "firstl",
  "last.first",
  "last",
];

/** Lowercase ASCII-ish token for use in an email local part. */
export function nameToken(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents: José -> Jose
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Builds the local part for a format. Returns null when a token is empty. */
export function localPartFor(format: PatternFormat, first: string, last: string): string | null {
  const f = nameToken(first);
  const l = nameToken(last);
  if (!f) return null;
  switch (format) {
    case "first.last":
      return l ? `${f}.${l}` : null;
    case "first_last":
      return l ? `${f}_${l}` : null;
    case "first-last":
      return l ? `${f}-${l}` : null;
    case "firstlast":
      return l ? `${f}${l}` : null;
    case "f.last":
      return l ? `${f.charAt(0)}.${l}` : null;
    case "flast":
      return l ? `${f.charAt(0)}${l}` : null;
    case "firstl":
      return l ? `${f}${l.charAt(0)}` : null;
    case "first":
      return f;
    case "last.first":
      return l ? `${l}.${f}` : null;
    case "last":
      return l || null;
    default:
      return null;
  }
}

/** Best-effort format of an existing address for a known first/last name. */
export function formatForEmail(
  email: string,
  first: string,
  last: string,
): PatternFormat | null {
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (!local) return null;
  for (const format of PATTERN_FORMATS) {
    if (localPartFor(format, first, last) === local) return format;
  }
  return null;
}

/**
 * The format a domain seems to use, inferred from addresses already seen on
 * the site: the format that explains the most of them, if any.
 */
export function inferDomainFormat(
  addresses: string[],
  candidates: Array<{ first: string; last: string }>,
): PatternFormat | null {
  const counts = new Map<PatternFormat, number>();
  for (const address of addresses) {
    for (const person of candidates) {
      const format = formatForEmail(address, person.first, person.last);
      if (format) counts.set(format, (counts.get(format) ?? 0) + 1);
    }
  }
  let best: PatternFormat | null = null;
  let bestCount = 0;
  for (const [format, count] of counts) {
    if (count > bestCount) {
      best = format;
      bestCount = count;
    }
  }
  return best;
}

// --- Support mailboxes -------------------------------------------------------
// These are never returned, whatever tier they would have landed in.

const SUPPORT_LOCALS = new Set([
  "support",
  "help",
  "helpdesk",
  "customer-support",
  "customer_support",
  "customersupport",
  "cs",
  "care",
  "customer-care",
]);

export function isSupportAddress(email: string): boolean {
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (SUPPORT_LOCALS.has(local)) return true;
  return /^(support|help|customer[-_.]?(support|care)|cs)[+._-]/.test(local);
}

// --- Domain scoping ---------------------------------------------------------

/**
 * True when the address belongs to the company's domain (or a subdomain of
 * it). Only these addresses may evidence the domain's naming pattern: an
 * article's or a vendor's address says nothing about how the company names
 * its mailboxes.
 */
export function isEmailAtDomain(email: string, domain: string): boolean {
  const at = email.lastIndexOf("@");
  if (at <= 0) return false;
  const host = email.slice(at + 1).toLowerCase();
  const target = domain.toLowerCase();
  return Boolean(host) && (host === target || host.endsWith(`.${target}`));
}

// --- Domain normalization ---------------------------------------------------

/**
 * Accepts "acme.com", "https://www.acme.com/careers" or "ACME.COM." and
 * returns the bare host, or null when it is not a valid domain.
 */
export function normalizeDomain(raw: string): string | null {
  let d = raw.trim().toLowerCase();
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  d = d.replace(/^[^/]*@/, ""); // tolerate an email being passed in
  d = d.split("/")[0]?.split("?")[0]?.split("#")[0] ?? "";
  d = d.replace(/:\d+$/, "");
  d = d.replace(/^www\./, "");
  d = d.replace(/\.$/, "");
  if (
    d.length < 3 ||
    d.length > 253 ||
    !/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d)
  ) {
    return null;
  }
  return d;
}
