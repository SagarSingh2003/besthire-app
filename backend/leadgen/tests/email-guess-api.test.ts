import pino from "pino";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/api/app.js";
import { EmailGuessService } from "../src/lib/email/email-guess-service.js";
import { VerificationQueue } from "../src/lib/email/queue.js";
import type { VerificationResult, Verifier } from "../src/lib/email/types.js";
import { MemoryEmailGuessStore } from "./helpers/memory-store.js";

const HEADERS = { "x-api-key": "test-key" };
const NOW = new Date("2026-12-07T00:00:00.000Z");

const defaultVerifier: Verifier = {
  name: "fake",
  verify: async (email: string): Promise<VerificationResult> =>
    email === "jane@acme.com"
      ? { status: "valid", detail: "accepted" }
      : { status: "invalid", detail: "rejected" },
};

function setup(options: { verifier?: Verifier; rateLimit?: number } = {}) {
  const store = new MemoryEmailGuessStore();
  store.contexts.set("acme.com", {
    companyId: "company-1",
    founders: [{ id: "founder-1", firstName: "Jane", lastName: "Doe", title: "CEO" }],
    founderAddresses: ["jane@acme.com"],
    siteAddresses: ["jane@acme.com"],
    domainPattern: null,
  });
  const queue = new VerificationQueue();
  const service = new EmailGuessService({
    store,
    verifier: options.verifier ?? defaultVerifier,
    queue,
    now: () => NOW,
  });
  const app: FastifyInstance = buildApp({
    logger: pino({ level: "silent" }),
    apiKeys: ["test-key"],
    rateLimitPerMinute: options.rateLimit ?? 60,
    emailGuess: { service },
  });
  return { app, store, queue };
}

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

const payload = { first: "Jane", last: "Doe", domain: "acme.com" };

describe("POST /v1/email-guess", () => {
  it("requires an API key", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({ method: "POST", url: "/v1/email-guess", payload });
    expect(response.statusCode).toBe(401);
  });

  it("returns ranked candidates immediately and verifies in the background", async () => {
    const { app, queue } = setup();
    apps.push(app);

    const post = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload,
    });
    expect(post.statusCode).toBe(200);
    const body = post.json();
    expect(body.cached).toBe(false);
    expect(body.status).toBe("pending");
    expect(body.candidates[0]).toMatchObject({
      email: "jane@acme.com",
      tier: "site_founder",
      suppressed: false,
    });
    expect(body.candidates.map((c: { tier: string }) => c.tier)).toContain("generic");
    expect(body.candidates.map((c: { tier: string }) => c.tier)).toContain("guess");

    await queue.idle();
    const get = await app.inject({
      method: "GET",
      url: `/v1/email-guess/${body.id}`,
      headers: HEADERS,
    });
    expect(get.statusCode).toBe(200);
    const fetched = get.json();
    expect(fetched.status).toBe("completed");
    expect(fetched.best).toMatchObject({ email: "jane@acme.com", status: "valid" });
    expect(fetched.needsContact).toBe(false);
  });

  it("serves the 30-day cache and re-runs with force", async () => {
    const { app, queue } = setup();
    apps.push(app);

    const first = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload,
    });
    await queue.idle();
    const second = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload,
    });
    expect(second.json().cached).toBe(true);
    expect(second.json().id).toBe(first.json().id);

    const forced = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload: { ...payload, force: true },
    });
    expect(forced.json().cached).toBe(false);
    expect(forced.json().id).not.toBe(first.json().id);
  });

  it("honors the suppression list", async () => {
    const { app, store } = setup();
    apps.push(app);
    store.suppressed.add("acme.com");

    const response = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload,
    });
    const body = response.json();
    expect(body.status).toBe("suppressed");
    expect(body.candidates).toEqual([]);
    expect(body.needsContact).toBe(true);
  });

  it("never reports valid for a catch-all domain", async () => {
    const catchAllVerifier: Verifier = {
      name: "fake",
      verify: async () => ({ status: "valid", detail: "accepted", catchAll: true }),
    };
    const { app, queue } = setup({ verifier: catchAllVerifier });
    apps.push(app);

    const post = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload,
    });
    await queue.idle();
    const get = await app.inject({
      method: "GET",
      url: `/v1/email-guess/${post.json().id}`,
      headers: HEADERS,
    });
    const fetched = get.json();
    expect(fetched.candidates.every((c: { status: string }) => c.status !== "valid")).toBe(true);
    expect(fetched.candidates.some((c: { status: string }) => c.status === "catch_all")).toBe(true);
  });

  it("sets needsContact when only generic/guess rungs exist", async () => {
    const { app, store, queue } = setup();
    apps.push(app);
    store.contexts.set("acme.com", {
      companyId: "company-1",
      founders: [],
      founderAddresses: [],
      siteAddresses: [],
      domainPattern: null,
    });

    const post = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload,
    });
    await queue.idle();
    const get = await app.inject({
      method: "GET",
      url: `/v1/email-guess/${post.json().id}`,
      headers: HEADERS,
    });
    expect(get.json().needsContact).toBe(true);
    expect(store.needsContactDomains.has("acme.com")).toBe(true);
  });

  it("validates the body with zod", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload: { first: "Jane" },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("Validation failed");
  });

  it("rate limits per API key", async () => {
    const { app } = setup({ rateLimit: 1 });
    apps.push(app);
    const first = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload,
    });
    const second = await app.inject({
      method: "POST",
      url: "/v1/email-guess",
      headers: HEADERS,
      payload: { ...payload, force: true },
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(429);
  });
});

describe("GET /v1/email-guess/:id", () => {
  it("404s for an unknown id", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "GET",
      url: "/v1/email-guess/00000000-0000-4000-8000-000000000000",
      headers: HEADERS,
    });
    expect(response.statusCode).toBe(404);
  });

  it("400s for a non-uuid id", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "GET",
      url: "/v1/email-guess/not-a-uuid",
      headers: HEADERS,
    });
    expect(response.statusCode).toBe(400);
  });
});
