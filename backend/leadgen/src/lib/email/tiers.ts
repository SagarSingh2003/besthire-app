// The ladder: rank every plausible address for a founder, best tier first,
// and score how much we trust each rung.

import { type Candidate, type EmailTier, type VerificationStatus, TIER_RANK } from "./types.js";
import {
  formatForEmail,
  inferDomainFormat,
  isEmailAtDomain,
  isSupportAddress,
  localPartFor,
  type PatternFormat,
} from "./patterns.js";

export const GENERIC_LOCALS = ["hello", "info"] as const;
/** Guesses probed when the domain has no better evidence. */
export const GUESS_FORMATS: PatternFormat[] = ["first", "first.last"];
/** Upper bound on site_pattern rungs to keep the ladder (and probes) small. */
const MAX_PATTERN_CANDIDATES = 3;

const BASE_CONFIDENCE: Record<EmailTier, number> = {
  site_founder: 0.9,
  site_pattern: 0.7,
  generic: 0.35,
  guess: 0.25,
};

/** What stage 1/2 discovery knows about a domain (leadgen.domain_patterns). */
export interface DomainPatternKnowledge {
  pattern: string | null;
  evidenceCount: number;
  catchAll?: boolean;
  mxProvider?: string | null;
}

export interface LadderContext {
  firstName: string;
  lastName: string;
  domain: string;
  /** Published founder addresses from site_emails (kind=founder). */
  founderAddresses?: string[];
  /** All addresses seen on the site, used as pattern evidence. */
  siteAddresses?: string[];
  domainPattern?: DomainPatternKnowledge | null;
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
export function buildLadder(context: LadderContext): Candidate[] {
  const domain = context.domain.toLowerCase();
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
  for (const email of context.founderAddresses ?? []) {
    if (!isEmailAtDomain(email, domain)) continue;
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
  // Only addresses at the company's domain can evidence its pattern.
  const siteAddresses = (context.siteAddresses ?? []).filter((email) =>
    isEmailAtDomain(email, domain),
  );
  const storedPattern = context.domainPattern?.pattern as PatternFormat | null | undefined;
  const inferredPattern =
    inferDomainFormat(siteAddresses, [{ first: context.firstName, last: context.lastName }]) ??
    null;
  const formats: Array<{ format: PatternFormat; evidence: number }> = [];
  if (storedPattern) {
    formats.push({
      format: storedPattern,
      evidence: Math.max(1, context.domainPattern?.evidenceCount ?? 1),
    });
  }
  if (inferredPattern && !formats.some((f) => f.format === inferredPattern)) {
    const matches = siteAddresses.filter(
      (a) => formatForEmail(a, context.firstName, context.lastName) === inferredPattern,
    ).length;
    formats.push({ format: inferredPattern, evidence: Math.max(1, matches) });
  }
  for (const { format, evidence } of formats.slice(0, MAX_PATTERN_CANDIDATES)) {
    const local = localPartFor(format, context.firstName, context.lastName);
    if (!local) continue;
    add({
      email: `${local}@${domain}`,
      tier: "site_pattern",
      confidence: confidenceFor("site_pattern", { patternEvidence: evidence }),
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
    const local = localPartFor(format, context.firstName, context.lastName);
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

/** The address the caller should act on: top rung that was not proven invalid. */
export function bestCandidate(candidates: Candidate[]): Candidate | null {
  const notInvalid = candidates.filter((c) => c.verificationStatus !== "invalid");
  return notInvalid[0] ?? candidates[0] ?? null;
}

/** Generic/guess (or nothing) means there is no founder address to write to. */
export function needsContact(best: { tier: EmailTier } | null): boolean {
  return !best || best.tier === "generic" || best.tier === "guess";
}
