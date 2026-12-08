// The ladder: rank every plausible address for a founder, best tier first,
// and score how much we trust each rung.

import {
  type Candidate,
  type EmailTier,
  type VerificationStatus,
  TIER_RANK,
} from "./types";
import {
  formatForEmail,
  isSupportAddress,
  localPartFor,
  orderedFormats,
  type DomainPatternData,
  type PatternFormat,
} from "./patterns";

export const GENERIC_LOCALS = ["hello", "info"] as const;
/** Formats worth probing beyond what the domain has already evidenced. */
const GUESS_FORMATS: PatternFormat[] = ["first", "first.last"];
/** Upper bound on site_pattern rungs to keep the ladder (and probes) small. */
const MAX_PATTERN_CANDIDATES = 4;

const BASE_CONFIDENCE: Record<EmailTier, number> = {
  site_founder: 0.9,
  site_pattern: 0.7,
  generic: 0.35,
  guess: 0.25,
};

export interface LadderInput {
  first: string;
  last: string;
  domain: string;
  /** Addresses published on the site/article that belong to a founder. */
  publishedFounderAddresses?: string[];
  /** Other addresses seen on the site, used as pattern evidence. */
  siteAddresses?: string[];
  /** Persisted domain knowledge from earlier stages. */
  domainPatterns?: DomainPatternData | null;
}

export interface ConfidenceEvidence {
  /** How many addresses on the domain back this format. */
  patternEvidence?: number;
  verification?: VerificationStatus | null;
  catchAll?: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Confidence in [0, 1] from tier, domain_patterns evidence, verification and
 * catch-all. Catch-all and generic/guess rungs are capped: they can be likely
 * but never look like a confirmed founder address.
 */
export function confidenceFor(tier: EmailTier, evidence: ConfidenceEvidence = {}): number {
  let confidence = BASE_CONFIDENCE[tier];
  const patternEvidence = evidence.patternEvidence ?? 0;

  if (tier === "site_pattern") confidence += Math.min(0.15, patternEvidence * 0.05);
  if (tier === "site_founder") confidence += 0.05;

  switch (evidence.verification) {
    case "valid":
      confidence += 0.05;
      break;
    case "greylisted":
      confidence -= 0.05;
      break;
    case "invalid":
      confidence *= 0.2;
      break;
    case "risky":
      confidence -= 0.1;
      break;
    default:
      break;
  }

  if (evidence.catchAll) confidence = Math.min(confidence, 0.45);
  if (tier === "generic") confidence = Math.min(confidence, 0.4);
  if (tier === "guess") confidence = Math.min(confidence, 0.35);

  return round2(clamp01(confidence));
}

/**
 * A catch-all domain accepts every mailbox, so an SMTP "accepted" answer there
 * proves nothing. This is the one place that rule is enforced.
 */
export function effectiveStatus(
  status: VerificationStatus,
  catchAll: boolean,
): VerificationStatus {
  return catchAll && status === "valid" ? "risky" : status;
}

/**
 * Builds the full ladder for one lookup, deduplicated and ranked
 * (tier first, confidence second). Support addresses are dropped.
 */
export function buildLadder(input: LadderInput): Candidate[] {
  const domain = input.domain.toLowerCase();
  const byEmail = new Map<string, Candidate>();

  const add = (candidate: Candidate) => {
    const key = candidate.email.toLowerCase();
    if (isSupportAddress(key)) return;
    const existing = byEmail.get(key);
    if (!existing || TIER_RANK[candidate.tier] < TIER_RANK[existing.tier]) {
      byEmail.set(key, candidate);
    }
  };

  // 1. site_founder: a founder's own address already published on the site/article.
  for (const email of input.publishedFounderAddresses ?? []) {
    if (!email.includes("@") || email.split("@").pop()?.toLowerCase() !== domain) continue;
    add({
      email: email.toLowerCase(),
      tier: "site_founder",
      confidence: confidenceFor("site_founder"),
      flagged: false,
      isFounder: true,
      isGeneric: false,
      isGuess: false,
      source: "site",
    });
  }

  // 2. site_pattern: the founder's name in a format the domain itself uses.
  const patternData = input.domainPatterns ?? null;
  const evidence = new Map<PatternFormat, number>();
  for (const f of patternData?.formats ?? []) evidence.set(f.format, f.count);
  for (const a of input.siteAddresses ?? []) {
    const format = formatForEmail(a, input.first, input.last);
    if (format) evidence.set(format, (evidence.get(format) ?? 0) + 1);
  }
  const formats = [
    ...orderedFormats(patternData).filter((f) => evidence.has(f)),
    ...[...evidence.keys()].filter((f) => !orderedFormats(patternData).includes(f)),
  ];
  for (const format of formats.slice(0, MAX_PATTERN_CANDIDATES)) {
    const local = localPartFor(format, input.first, input.last);
    if (!local) continue;
    add({
      email: `${local}@${domain}`,
      tier: "site_pattern",
      confidence: confidenceFor("site_pattern", { patternEvidence: evidence.get(format) ?? 0 }),
      flagged: false,
      isFounder: false,
      isGeneric: false,
      isGuess: false,
      pattern: format,
      source: "pattern",
    });
  }

  // 3. generic mailboxes: stored and flagged, never presented as the founder's.
  for (const local of GENERIC_LOCALS) {
    add({
      email: `${local}@${domain}`,
      tier: "generic",
      confidence: confidenceFor("generic"),
      flagged: true,
      isFounder: false,
      isGeneric: true,
      isGuess: false,
      source: "mailbox",
    });
  }

  // 4. guesses: bare first@ / first.last@, always flagged as guesses.
  for (const format of GUESS_FORMATS) {
    const local = localPartFor(format, input.first, input.last);
    if (!local) continue;
    add({
      email: `${local}@${domain}`,
      tier: "guess",
      confidence: confidenceFor("guess"),
      flagged: true,
      isFounder: false,
      isGeneric: false,
      isGuess: true,
      pattern: format,
      source: "guess",
    });
  }

  return [...byEmail.values()].sort(
    (a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || b.confidence - a.confidence,
  );
}

/** The address the caller should act on: a verified rung if any, else the top rung. */
export function bestCandidate(candidates: Candidate[]): Candidate | null {
  const notInvalid = candidates.filter((c) => c.verificationStatus !== "invalid");
  return notInvalid[0] ?? candidates[0] ?? null;
}

/** Generic/guess (or nothing) means there is no founder address to write to. */
export function needsContact(best: Candidate | null): boolean {
  return !best || best.tier === "generic" || best.tier === "guess";
}
