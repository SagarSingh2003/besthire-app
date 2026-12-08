import { describe, expect, it } from "vitest";
import { ThirdPartyVerifier } from "../src/lib/verifiers/third-party.js";
import { CompositeVerifier } from "../src/lib/verifiers/composite.js";
import type { VerificationResult } from "../src/lib/email/types.js";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("ThirdPartyVerifier", () => {
  it("is disabled without an API key and says so", async () => {
    const verifier = new ThirdPartyVerifier({});
    expect(verifier.enabled).toBe(false);
    const result = await verifier.verify("a@acme.com");
    expect(result.status).toBe("unknown");
    expect(result.detail).toMatch(/not configured/);
  });

  it("posts the address with the API key and maps provider statuses", async () => {
    let seenUrl = "";
    let seenAuth = "";
    const verifier = new ThirdPartyVerifier({
      apiKey: "secret",
      url: "https://verify.test/v1/check",
      fetchImpl: async (input, init) => {
        seenUrl = String(input);
        seenAuth = String((init?.headers as Record<string, string>)?.authorization);
        return jsonResponse({ status: "deliverable" });
      },
    });
    expect(verifier.enabled).toBe(true);
    const result = await verifier.verify("a@acme.com");
    expect(result.status).toBe("valid");
    expect(seenUrl).toBe("https://verify.test/v1/check");
    expect(seenAuth).toBe("Bearer secret");
  });

  it("maps risky/undeliverable spellings", async () => {
    for (const [raw, expected] of [
      ["undeliverable", "invalid"],
      ["accept_all", "risky"],
      ["deferred", "greylisted"],
      ["something-new", "unknown"],
    ] as const) {
      const verifier = new ThirdPartyVerifier({
        apiKey: "k",
        url: "https://verify.test",
        fetchImpl: async () => jsonResponse({ result: raw }),
      });
      expect((await verifier.verify("a@acme.com")).status).toBe(expected);
    }
  });

  it("normalizes HTTP and network failures to unknown", async () => {
    const http = new ThirdPartyVerifier({
      apiKey: "k",
      url: "https://verify.test",
      fetchImpl: async () => jsonResponse({ error: "nope" }, 500),
    });
    expect((await http.verify("a@acme.com")).status).toBe("unknown");

    const network = new ThirdPartyVerifier({
      apiKey: "k",
      url: "https://verify.test",
      fetchImpl: async () => {
        throw new Error("boom");
      },
    });
    const result = await network.verify("a@acme.com");
    expect(result.status).toBe("unknown");
    expect(result.detail).toMatch(/boom/);
  });
});

describe("CompositeVerifier", () => {
  const smtpReturning = (
    result: VerificationResult,
    provider: string | null = "other",
    onVerify?: () => void,
  ) => ({
    mxProviderFor: async () => provider,
    verify: async () => {
      onVerify?.();
      return result;
    },
  });
  const thirdParty = (result: VerificationResult) => ({
    enabled: true,
    verify: async () => result,
  });

  it("uses third-party as fallback when SMTP is blocked", async () => {
    const verifier = new CompositeVerifier({
      smtp: smtpReturning({ status: "unknown", detail: "connect failed: ECONNREFUSED" }),
      thirdParty: thirdParty({ status: "valid", detail: "provider says ok" }),
    });
    const result = await verifier.verify("a@acme.com");
    expect(result.status).toBe("valid");
    expect(result.detail).toMatch(/third-party/);
  });

  it("prefers third-party for Google/Microsoft MX without probing SMTP", async () => {
    let smtpCalled = false;
    const verifier = new CompositeVerifier({
      smtp: smtpReturning({ status: "invalid" }, "google", () => {
        smtpCalled = true;
      }),
      thirdParty: thirdParty({ status: "valid", detail: "ok" }),
    });
    const result = await verifier.verify("a@gmail.com");
    expect(result.status).toBe("valid");
    expect(smtpCalled).toBe(false);
  });

  it("keeps a greylisted SMTP answer (no fallback)", async () => {
    const verifier = new CompositeVerifier({
      smtp: smtpReturning({ status: "greylisted", detail: "RCPT 451" }),
      thirdParty: thirdParty({ status: "valid" }),
    });
    expect((await verifier.verify("a@acme.com")).status).toBe("greylisted");
  });

  it("keeps the SMTP verdict when third-party is disabled", async () => {
    const verifier = new CompositeVerifier({
      smtp: smtpReturning({ status: "invalid", detail: "RCPT 550" }),
      thirdParty: { enabled: false, verify: async () => ({ status: "valid" }) },
    });
    expect((await verifier.verify("a@acme.com")).status).toBe("invalid");
  });
});
