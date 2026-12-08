// Emailable (https://emailable.com) adapter for the third-party verifier.
//
// Emailable's API is a GET with query parameters and returns its verdict in
// `state`/`reason`. It is used as a FALLBACK only: its free tier can run out,
// so a 429/402 opens a cooldown during which no calls are made at all.

import type { VerificationResult, Verifier } from "../email/types.js";

export interface EmailableVerifierOptions {
  apiKey?: string;
  /** Base endpoint, e.g. https://api.emailable.com/v1/verify (query rebuilt). */
  url?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** After a 429/402, stay quiet for this long. */
  cooldownMs?: number;
  now?: () => number;
}

/** The subset of Emailable's response we rely on. */
export interface EmailableResponse {
  state?: string;
  reason?: string;
  score?: number;
  accept_all?: boolean;
  role?: boolean;
  disposable?: boolean;
  mailbox_full?: boolean;
  did_you_mean?: string | null;
}

export function isEmailableUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "emailable.com" || host.endsWith(".emailable.com");
  } catch {
    return false;
  }
}

/**
 * Maps Emailable's answer onto our statuses. A catch-all/role/disposable
 * address is never valid (same rule as the SMTP verifier).
 */
export function mapEmailableResponse(data: EmailableResponse): VerificationResult {
  const state = (data.state ?? "").toLowerCase();
  const reason = data.reason ? ` (${data.reason})` : "";
  const flags = [
    ...(data.accept_all ? ["accept_all"] : []),
    ...(data.role ? ["role"] : []),
    ...(data.disposable ? ["disposable"] : []),
  ];

  if (state === "delivered") {
    if (flags.length > 0) {
      return {
        status: "risky",
        detail: `emailable: delivered but ${flags.join("/")}${reason}`,
        ...(data.accept_all ? { catchAll: true } : {}),
      };
    }
    return { status: "valid", detail: `emailable: delivered${reason}` };
  }
  if (state === "undeliverable") {
    return { status: "invalid", detail: `emailable: undeliverable${reason}` };
  }
  if (state === "unknown") {
    // Timeouts/greylisting are worth retrying later; other unknowns are not.
    const transient = /timeout|no_connect|unavailable|grey|defer/i.test(data.reason ?? "");
    return {
      status: transient ? "greylisted" : "unknown",
      detail: `emailable: unknown${reason}`,
    };
  }
  return {
    status: "unknown",
    detail: `emailable: unexpected state "${data.state ?? "missing"}"`,
  };
}

export class EmailableVerifier implements Verifier {
  readonly name = "emailable";

  private readonly apiKey?: string;
  private readonly url?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private openUntil = 0;

  constructor(options: EmailableVerifierOptions = {}) {
    this.apiKey = options.apiKey;
    this.url = options.url;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.cooldownMs = options.cooldownMs ?? 15 * 60 * 1000;
    this.now = options.now ?? Date.now;
  }

  get enabled(): boolean {
    return Boolean(this.apiKey && this.url);
  }

  /** True while the free tier is cooling down after a 429/402. */
  isCoolingDown(): boolean {
    return this.openUntil > this.now();
  }

  async verify(email: string): Promise<VerificationResult> {
    const apiKey = this.apiKey;
    const url = this.url;
    if (!apiKey || !url) {
      return { status: "unknown", detail: "third-party verifier not configured" };
    }
    if (this.isCoolingDown()) {
      return {
        status: "unknown",
        detail: "emailable quota/rate limit cooldown, keeping the SMTP result",
      };
    }

    let requestUrl: URL;
    try {
      requestUrl = new URL(url);
    } catch {
      return { status: "unknown", detail: "invalid verifier URL" };
    }
    // One source of truth for the key: overrides anything embedded in the URL.
    requestUrl.searchParams.set("email", email);
    requestUrl.searchParams.set("api_key", apiKey);

    try {
      const response = await this.fetchImpl(requestUrl, {
        method: "GET",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (response.status === 429 || response.status === 402) {
        this.openUntil = this.now() + this.cooldownMs;
        return {
          status: "unknown",
          detail:
            response.status === 429
              ? "emailable rate limited (429), cooling down"
              : "emailable quota exhausted (402), cooling down",
        };
      }
      if (!response.ok) {
        return { status: "unknown", detail: `emailable HTTP ${response.status}` };
      }
      return mapEmailableResponse((await response.json()) as EmailableResponse);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { status: "unknown", detail: `emailable request failed: ${message}` };
    }
  }
}
