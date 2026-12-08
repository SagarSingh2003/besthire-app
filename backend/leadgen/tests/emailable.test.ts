import { describe, expect, it } from "vitest";
import {
  EmailableVerifier,
  isEmailableUrl,
  mapEmailableResponse,
} from "../src/lib/verifiers/emailable.js";
import { CompositeVerifier } from "../src/lib/verifiers/composite.js";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("isEmailableUrl", () => {
  it("recognizes Emailable endpoints only", () => {
    expect(isEmailableUrl("https://api.emailable.com/v1/verify")).toBe(true);
    expect(isEmailableUrl("https://emailable.com/v1/verify")).toBe(true);
    expect(isEmailableUrl("https://verify.example.com/v1/check")).toBe(false);
    expect(isEmailableUrl(undefined)).toBe(false);
    expect(isEmailableUrl("not a url")).toBe(false);
  });
});

describe("mapEmailableResponse", () => {
  it("maps delivered to valid", () => {
    expect(mapEmailableResponse({ state: "delivered", reason: "accepted_email" })).toMatchObject({
      status: "valid",
    });
  });

  it("never returns valid for catch-all, role or disposable addresses", () => {
    expect(mapEmailableResponse({ state: "delivered", accept_all: true })).toMatchObject({
      status: "risky",
      catchAll: true,
    });
    expect(mapEmailableResponse({ state: "delivered", role: true })).toMatchObject({
      status: "risky",
    });
    expect(mapEmailableResponse({ state: "delivered", disposable: true })).toMatchObject({
      status: "risky",
    });
  });

  it("maps undeliverable to invalid", () => {
    expect(mapEmailableResponse({ state: "undeliverable", reason: "rejected_email" })).toMatchObject(
      { status: "invalid" },
    );
  });

  it("treats transient unknowns as greylisted", () => {
    expect(mapEmailableResponse({ state: "unknown", reason: "timeout" })).toMatchObject({
      status: "greylisted",
    });
    expect(mapEmailableResponse({ state: "unknown", reason: "low_quality" })).toMatchObject({
      status: "unknown",
    });
  });

  it("handles missing/garbage states", () => {
    expect(mapEmailableResponse({})).toMatchObject({ status: "unknown" });
  });
});

describe("EmailableVerifier", () => {
  it("GETs the endpoint with email and the env key (overriding an embedded key)", async () => {
    let seen: URL | null = null;
    const verifier = new EmailableVerifier({
      apiKey: "env-key",
      url: "https://api.emailable.com/v1/verify?api_key=stale&format=json",
      fetchImpl: async (input) => {
        seen = new URL(String(input));
        return json({ state: "delivered", reason: "accepted_email" });
      },
    });

    const result = await verifier.verify("jane@acme.com");

    expect(result.status).toBe("valid");
    expect(seen).not.toBeNull();
    const url = seen as unknown as URL;
    expect(url.searchParams.get("email")).toBe("jane@acme.com");
    expect(url.searchParams.get("api_key")).toBe("env-key");
    expect(url.searchParams.get("format")).toBe("json");
  });

  it("is disabled without a key or URL", async () => {
    expect(new EmailableVerifier({}).enabled).toBe(false);
    expect((await new EmailableVerifier({}).verify("a@b.com")).status).toBe("unknown");
  });

  it("stops calling after a 429 and resumes after the cooldown", async () => {
    let now = 0;
    let calls = 0;
    const verifier = new EmailableVerifier({
      apiKey: "k",
      url: "https://api.emailable.com/v1/verify",
      cooldownMs: 1_000,
      now: () => now,
      fetchImpl: async () => {
        calls += 1;
        return new Response("limited", { status: 429 });
      },
    });

    expect((await verifier.verify("a@b.com")).detail).toMatch(/cooling down/);
    expect(calls).toBe(1);
    expect(verifier.isCoolingDown()).toBe(true);

    expect((await verifier.verify("a@b.com")).detail).toMatch(/cooldown/);
    expect(calls).toBe(1); // no network during cooldown

    now = 1_001;
    await verifier.verify("a@b.com");
    expect(calls).toBe(2);
  });

  it("cools down on 402 (quota exhausted)", async () => {
    let calls = 0;
    const verifier = new EmailableVerifier({
      apiKey: "k",
      url: "https://api.emailable.com/v1/verify",
      fetchImpl: async () => {
        calls += 1;
        return new Response("quota", { status: 402 });
      },
    });
    const result = await verifier.verify("a@b.com");
    expect(result.detail).toMatch(/quota exhausted/);
    expect(verifier.isCoolingDown()).toBe(true);
    await verifier.verify("a@b.com");
    expect(calls).toBe(1);
  });

  it("never leaks the API key into results", async () => {
    const verifier = new EmailableVerifier({
      apiKey: "super-secret-key",
      url: "https://api.emailable.com/v1/verify",
      fetchImpl: async () => {
        throw new Error("network down");
      },
    });
    const result = await verifier.verify("a@b.com");
    expect(JSON.stringify(result)).not.toContain("super-secret-key");
    expect(result.status).toBe("unknown");
  });

  it("works as the composite's fallback verifier", async () => {
    const emailable = new EmailableVerifier({
      apiKey: "k",
      url: "https://api.emailable.com/v1/verify",
      fetchImpl: async () => json({ state: "delivered" }),
    });
    const composite = new CompositeVerifier({
      smtp: {
        mxProviderFor: async () => "google",
        verify: async () => ({ status: "unknown", detail: "should not be called" }),
      },
      thirdParty: emailable,
    });
    expect((await composite.verify("a@gmail.com")).status).toBe("valid");
  });
});
