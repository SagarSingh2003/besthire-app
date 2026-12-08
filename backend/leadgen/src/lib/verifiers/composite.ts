// Chooses between SMTP and third-party verification: third-party is used when
// the MX provider is Google/Microsoft (SMTP probes are rarely answered there),
// or as a fallback when SMTP is blocked/throttled.

import type { VerificationResult, Verifier } from "../email/types.js";
import type { SmtpVerifier } from "./smtp.js";
import type { ThirdPartyVerifier } from "./third-party.js";

export interface CompositeVerifierDeps {
  smtp: Pick<SmtpVerifier, "verify" | "mxProviderFor">;
  thirdParty: Pick<ThirdPartyVerifier, "enabled" | "verify">;
}

/** True when SMTP could not answer because of blocking/throttling, not a verdict. */
export function isBlockedOrThrottled(result: VerificationResult): boolean {
  if (result.status !== "unknown") return false;
  return /circuit open|blocked|throttl|timeout|connect failed|refused|closed|inconclusive/i.test(
    result.detail ?? "",
  );
}

export class CompositeVerifier implements Verifier {
  readonly name = "composite";

  constructor(private readonly deps: CompositeVerifierDeps) {}

  async verify(email: string): Promise<VerificationResult> {
    const { smtp, thirdParty } = this.deps;
    const domain = email.slice(email.lastIndexOf("@") + 1);

    const provider = await smtp.mxProviderFor(domain);
    if (thirdParty.enabled && (provider === "google" || provider === "microsoft")) {
      const result = await thirdParty.verify(email);
      if (result.status !== "unknown") {
        return {
          ...result,
          detail: `third-party (${provider} mx): ${result.detail ?? result.status}`,
        };
      }
    }

    const smtpResult = await smtp.verify(email);
    if (thirdParty.enabled && isBlockedOrThrottled(smtpResult)) {
      const fallback = await thirdParty.verify(email);
      if (fallback.status !== "unknown") {
        return {
          ...fallback,
          detail: `smtp ${smtpResult.status} (${smtpResult.detail ?? "no detail"}); third-party: ${
            fallback.detail ?? fallback.status
          }`,
        };
      }
      return {
        ...smtpResult,
        detail: `${smtpResult.detail ?? smtpResult.status}; third-party: ${
          fallback.detail ?? fallback.status
        }`,
      };
    }
    return smtpResult;
  }
}
