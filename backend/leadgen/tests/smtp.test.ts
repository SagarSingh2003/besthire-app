import { describe, expect, it } from "vitest";
import { SmtpVerifier, providerForHost } from "../src/lib/verifiers/smtp.js";
import type { SmtpVerifierOptions } from "../src/lib/verifiers/smtp.js";
import { startFakeSmtp, unusedPort } from "./helpers/fake-smtp.js";

function verifierFor(port: number, extra: SmtpVerifierOptions = {}) {
  return new SmtpVerifier({
    port,
    timeoutMs: 1_000,
    resolveMx: async () => [{ exchange: "127.0.0.1", priority: 10 }],
    resolveHost: async () => ["127.0.0.1"],
    randomLocal: () => "zzq7x4k9m2v8",
    ...extra,
  });
}

describe("SmtpVerifier", () => {
  it("marks an accepted mailbox valid and never sends DATA", async () => {
    const smtp = await startFakeSmtp({ accepted: ["alex@example.com"] });
    try {
      const result = await verifierFor(smtp.port).verify("alex@example.com");
      expect(result.status).toBe("valid");
      expect(result.mxProvider).toBe("other");
      expect(smtp.commands.some((c) => c.toUpperCase().startsWith("DATA"))).toBe(false);
    } finally {
      await smtp.close();
    }
  });

  it("marks a rejected mailbox invalid", async () => {
    const smtp = await startFakeSmtp({ accepted: ["real@example.com"] });
    try {
      const result = await verifierFor(smtp.port).verify("nobody@example.com");
      expect(result.status).toBe("invalid");
    } finally {
      await smtp.close();
    }
  });

  it("treats 4xx as greylisted, never invalid", async () => {
    const smtp = await startFakeSmtp({ greylisted: ["grey@example.com"] });
    try {
      const result = await verifierFor(smtp.port).verify("grey@example.com");
      expect(result.status).toBe("greylisted");
      expect(result.detail).toMatch(/greylist/i);
    } finally {
      await smtp.close();
    }
  });

  it("never yields valid on a catch-all domain", async () => {
    const smtp = await startFakeSmtp({ catchAll: true });
    try {
      const result = await verifierFor(smtp.port).verify("someone@example.com");
      expect(result.catchAll).toBe(true);
      expect(result.status).toBe("risky");
      expect(result.status).not.toBe("valid");
      // The gibberish probe was actually tried.
      expect(smtp.commands.some((c) => c.includes("zzq7x4k9m2v8@example.com"))).toBe(true);
    } finally {
      await smtp.close();
    }
  });

  it("caps concurrent RCPT probes per MX host", async () => {
    const smtp = await startFakeSmtp({ rejectAll: true, rcptDelayMs: 40 });
    try {
      const verifier = verifierFor(smtp.port, { maxPerMx: 2 });
      await Promise.all(
        Array.from({ length: 6 }, () => verifier.verify("a@example.com")),
      );
      expect(smtp.maxConcurrentRcpt).toBeLessThanOrEqual(2);
      expect(smtp.maxConcurrentRcpt).toBeGreaterThan(0);
    } finally {
      await smtp.close();
    }
  });

  it("opens the circuit after repeated network failures and fails fast", async () => {
    const port = await unusedPort();
    const verifier = verifierFor(port, {
      breakerThreshold: 2,
      breakerCooldownMs: 60_000,
      timeoutMs: 200,
    });

    const first = await verifier.verify("a@example.com");
    const second = await verifier.verify("a@example.com");
    const third = await verifier.verify("a@example.com");

    expect(first.status).toBe("unknown");
    expect(second.status).toBe("unknown");
    expect(third.status).toBe("unknown");
    expect(third.detail).toMatch(/circuit open/i);
  });

  it("maps MX hostnames to mail providers", () => {
    expect(providerForHost("aspmx.l.google.com")).toBe("google");
    expect(providerForHost("acme-com.mail.protection.outlook.com")).toBe("microsoft");
    expect(providerForHost("mx1.example.net")).toBe("other");
  });
});
