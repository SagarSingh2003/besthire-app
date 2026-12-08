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
      return l ? `${f[0]}.${l}` : null;
    case "flast":
      return l ? `${f[0]}${l}` : null;
    case "firstl":
      return l ? `${f}${l[0]}` : null;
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
export function formatForEmail(email: string, first: string, last: string): PatternFormat | null {
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (!local) return null;
  for (const format of PATTERN_FORMATS) {
    if (localPartFor(format, first, last) === local) return format;
  }
  return null;
}

/**
 * Formats evidenced by addresses already seen on the site: generate each format
 * for this founder's name and count how many known addresses it explains.
 */
export function formatsForName(
  first: string,
  last: string,
  addresses: string[],
): Array<{ format: PatternFormat; count: number }> {
  const locals = new Set(
    addresses.map((a) => a.split("@")[0]?.toLowerCase()).filter((x): x is string => Boolean(x)),
  );
  const out: Array<{ format: PatternFormat; count: number }> = [];
  for (const format of PATTERN_FORMATS) {
    const local = localPartFor(format, first, last);
    if (local && locals.has(local)) out.push({ format, count: 1 });
  }
  return out;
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

// --- Domain normalization ---------------------------------------------------

/**
 * Accepts "acme.com", "https://www.acme.com/careers" or "ACME.COM." and
 * returns the bare registrable host, or null when it is not a valid domain.
 */
export function normalizeDomain(raw: string): string | null {
  let d = raw.trim().toLowerCase();
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  d = d.replace(/^[^/]*@/, ""); // tolerate an email being passed in
  d = d.split("/")[0].split("?")[0].split("#")[0];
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

// --- Persisted domain knowledge --------------------------------------------

/**
 * Shape of `domain_patterns.data`. Stage 1/2 discovery fills publishedAddresses
 * and siteAddresses; verification appends formats, catch-all facts and the last
 * address that actually verified.
 */
export interface DomainPatternData {
  formats?: Array<{ format: PatternFormat; count: number }>;
  publishedAddresses?: Array<{ email: string; source?: string; isFounder?: boolean }>;
  siteAddresses?: string[];
  catchAll?: boolean;
  mxProvider?: string;
  lastValidEmail?: string;
  lastValidAt?: string;
}

/** Merges a newly evidenced format into the data, incrementing its count. */
export function addFormatEvidence(
  data: DomainPatternData,
  format: PatternFormat,
  increment = 1,
): DomainPatternData {
  const formats = [...(data.formats ?? [])];
  const existing = formats.find((f) => f.format === format);
  if (existing) existing.count += increment;
  else formats.push({ format, count: increment });
  formats.sort((a, b) => b.count - a.count);
  return { ...data, formats };
}

/** Ordered formats for a domain, strongest evidence first. */
export function orderedFormats(data: DomainPatternData | null | undefined): PatternFormat[] {
  return [...(data?.formats ?? [])]
    .sort((a, b) => b.count - a.count)
    .map((f) => f.format)
    .filter((f, i, all) => all.indexOf(f) === i);
}
