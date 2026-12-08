// Shared vocabulary for the email finder's verification stage.

/** Final verification outcome for one address. */
export type VerificationStatus = "valid" | "invalid" | "unknown" | "risky" | "greylisted";

/**
 * A verifier answers one question: can this mailbox receive mail?
 * `detail` is human-readable and safe to persist; `mxProvider`/`catchAll`
 * are filled in by the SMTP verifier when it has them.
 */
export interface VerificationResult {
  status: VerificationStatus;
  detail?: string;
  mxProvider?: string | null;
  catchAll?: boolean;
}

/**
 * The single interface both SmtpVerifier and ThirdPartyVerifier implement.
 * Callers never depend on how the answer was obtained.
 */
export interface Verifier {
  readonly name: string;
  verify(email: string): Promise<VerificationResult>;
}

/** Where an address came from, best first. */
export type EmailTier = "site_founder" | "site_pattern" | "generic" | "guess";

export const TIER_RANK: Record<EmailTier, number> = {
  site_founder: 1,
  site_pattern: 2,
  generic: 3,
  guess: 4,
};

/** One rung of the ladder for a single (first, last, domain) lookup. */
export interface Candidate {
  email: string;
  tier: EmailTier;
  confidence: number;
  /** True for generic mailboxes and for every guessed address. */
  flagged: boolean;
  isFounder: boolean;
  isGeneric: boolean;
  isGuess: boolean;
  /** Address format that produced this candidate, e.g. "first.last". */
  pattern?: string;
  /** Where the rung came from (e.g. "site", "article", "pattern", "mailbox"). */
  source?: string;
  /** Last verification outcome, when one has run. */
  verificationStatus?: VerificationStatus | null;
  verificationDetail?: string | null;
  mxProvider?: string | null;
  catchAll?: boolean;
}

export function isVerificationStatus(value: unknown): value is VerificationStatus {
  return (
    value === "valid" ||
    value === "invalid" ||
    value === "unknown" ||
    value === "risky" ||
    value === "greylisted"
  );
}
