// Third-party verification: same interface as SMTP, enabled by an env key and
// used as a fallback when SMTP cannot give an answer.

import type { VerificationResult, Verifier, VerificationStatus } from "../email/types.js";

export interface ThirdPartyVerifierOptions {
  apiKey?: string;
  url?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Provider payloads vary; normalize the common spellings to our statuses. */
export function normalizeProviderStatus(raw: unknown): VerificationStatus {
  const value = String(raw ?? "").toLowerCase();
  if (["valid", "deliverable", "ok", "accepted"].includes(value)) return "valid";
  if (["invalid", "undeliverable", "rejected", "bounced"].includes(value)) return "invalid";
  if (["greylisted", "greylist", "deferred", "temporary"].includes(value)) return "greylisted";
  if (["risky", "catch_all", "catch-all", "accept_all", "role", "disposable"].includes(value)) {
    return "risky";
  }
  return "unknown";
}

export class ThirdPartyVerifier implements Verifier {
  readonly name = "third-party";

  private readonly apiKey: string | undefined;
  private readonly url: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ThirdPartyVerifierOptions = {}) {
    this.apiKey = options.apiKey;
    this.url = options.url;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  get enabled(): boolean {
    return Boolean(this.apiKey && this.url);
  }

  async verify(email: string): Promise<VerificationResult> {
    if (!this.enabled) {
      return { status: "unknown", detail: "third-party verifier not configured" };
    }
    try {
      const response = await this.fetchImpl(this.url as string, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({ email }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        return { status: "unknown", detail: `third-party HTTP ${response.status}` };
      }
      const data = (await response.json()) as { status?: unknown; result?: unknown; detail?: unknown };
      const status = normalizeProviderStatus(data.status ?? data.result);
      const detail = typeof data.detail === "string" ? data.detail : `third-party: ${status}`;
      return { status, detail };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { status: "unknown", detail: `third-party error: ${message}` };
    }
  }
}
