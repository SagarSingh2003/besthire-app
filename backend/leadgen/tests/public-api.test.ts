import pino from "pino";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/api/app.js";
import type {
  CompanyReadStore,
  CompanyRecord,
  CompanySearchQuery,
} from "../src/lib/api/companies.js";
import { MemorySuppressionStore } from "./helpers/memory-suppression-store.js";

const HEADERS = { "x-api-key": "test-key" };
const COMPANY_ID = "00000000-0000-4000-8000-000000000001";

const record = (over: Partial<CompanyRecord> = {}): CompanyRecord => ({
  id: COMPANY_ID,
  name: "Acme AI",
  domain: "acme.com",
  linkedinUrl: "https://www.linkedin.com/company/acme-ai",
  status: "enriched",
  skipReason: null,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  founders: [{ id: "f1", firstName: "Jane", lastName: "Doe", title: "CEO" }],
  emails: [
    {
      email: "jane@acme.com",
      tier: "site_pattern",
      status: "valid",
      confidence: 0.85,
      founderId: "f1",
    },
    { email: "hello@acme.com", tier: "generic", status: "valid", confidence: 0.4, founderId: null },
  ],
  ...over,
});

function setup() {
  const queries: CompanySearchQuery[] = [];
  const companies: CompanyRecord[] = [record()];
  const store: CompanyReadStore = {
    search: async (query) => {
      queries.push(query);
      return companies;
    },
    byId: async (id) => companies.find((company) => company.id === id) ?? null,
  };
  const suppressions = new MemorySuppressionStore();
  const app = buildApp({
    logger: pino({ level: "silent" }),
    apiKeys: ["test-key"],
    rateLimitPerMinute: 100,
    publicApi: {
      companies: store,
      suppressions,
      metrics: { render: async () => "leadgen_test 1\n" },
    },
  });
  return { app, queries, suppressions, companies };
}

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

describe("GET /v1/companies", () => {
  it("requires an API key", async () => {
    const { app } = setup();
    apps.push(app);
    expect((await app.inject({ method: "GET", url: "/v1/companies" })).statusCode).toBe(401);
  });

  it("passes status, since and needs_contact filters through", async () => {
    const { app, queries } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "GET",
      url: "/v1/companies?status=needs_contact&needs_contact=true&since=2026-12-01T00:00:00Z&limit=10",
      headers: HEADERS,
    });
    expect(response.statusCode).toBe(200);
    expect(queries[0]).toMatchObject({
      status: "needs_contact",
      needsContact: true,
      limit: 10,
    });
    expect(queries[0]?.since?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("rejects an unknown status", async () => {
    const { app } = setup();
    apps.push(app);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/v1/companies?status=nope",
          headers: HEADERS,
        })
      ).statusCode,
    ).toBe(400);
  });

  it("removes suppressed emails from results", async () => {
    const { app, suppressions } = setup();
    apps.push(app);
    await suppressions.add({ value: "hello@acme.com", kind: "email", reason: "opt-out" });

    const body = (
      await app.inject({ method: "GET", url: "/v1/companies", headers: HEADERS })
    ).json();
    const company = body.companies[0];
    expect(company.emails.map((e: { email: string }) => e.email)).toEqual(["jane@acme.com"]);
    expect(company.suppressedEmails).toEqual(["hello@acme.com"]);
  });

  it("hides companies whose domain is suppressed", async () => {
    const { app, suppressions } = setup();
    apps.push(app);
    await suppressions.add({ value: "acme.com", kind: "domain", reason: "opt-out" });

    const body = (
      await app.inject({ method: "GET", url: "/v1/companies", headers: HEADERS })
    ).json();
    expect(body.companies).toEqual([]);
  });
});

describe("GET /v1/companies/:id", () => {
  it("returns founders, emails with tier+confidence, LinkedIn and skip reason", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "GET",
      url: `/v1/companies/${COMPANY_ID}`,
      headers: HEADERS,
    });
    expect(response.statusCode).toBe(200);
    const company = response.json().company;
    expect(company).toMatchObject({
      name: "Acme AI",
      linkedinUrl: "https://www.linkedin.com/company/acme-ai",
      skipReason: null,
    });
    expect(company.founders).toHaveLength(1);
    expect(company.emails[0]).toMatchObject({ tier: "site_pattern", confidence: 0.85 });
  });

  it("404s for an unknown or suppressed company", async () => {
    const { app, suppressions } = setup();
    apps.push(app);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/v1/companies/00000000-0000-4000-8000-000000000099",
          headers: HEADERS,
        })
      ).statusCode,
    ).toBe(404);

    await suppressions.add({ value: "acme.com", kind: "domain", reason: "opt-out" });
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/v1/companies/${COMPANY_ID}`,
          headers: HEADERS,
        })
      ).statusCode,
    ).toBe(404);
  });

  it("400s for a non-uuid id", async () => {
    const { app } = setup();
    apps.push(app);
    expect(
      (
        await app.inject({ method: "GET", url: "/v1/companies/nope", headers: HEADERS })
      ).statusCode,
    ).toBe(400);
  });
});

describe("suppression API", () => {
  it("requires an API key", async () => {
    const { app } = setup();
    apps.push(app);
    expect((await app.inject({ method: "GET", url: "/v1/suppressions" })).statusCode).toBe(401);
  });

  it("adds an email (inferred kind, normalized)", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "POST",
      url: "/v1/suppressions",
      headers: HEADERS,
      payload: { value: "Jane.Doe@Acme.COM", reason: "unsubscribe" },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().suppression).toMatchObject({
      value: "jane.doe@acme.com",
      kind: "email",
      reason: "unsubscribe",
    });
  });

  it("adds a domain (www stripped)", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "POST",
      url: "/v1/suppressions",
      headers: HEADERS,
      payload: { value: "WWW.Acme.COM" },
    });
    expect(response.json().suppression).toMatchObject({ value: "acme.com", kind: "domain" });
  });

  it("rejects invalid values", async () => {
    const { app } = setup();
    apps.push(app);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/suppressions",
          headers: HEADERS,
          payload: { value: "not an email@" },
        })
      ).statusCode,
    ).toBe(400);
  });

  it("lists and removes entries", async () => {
    const { app } = setup();
    apps.push(app);
    await app.inject({
      method: "POST",
      url: "/v1/suppressions",
      headers: HEADERS,
      payload: { value: "acme.com" },
    });
    const list = await app.inject({ method: "GET", url: "/v1/suppressions", headers: HEADERS });
    expect(list.json().suppressions).toHaveLength(1);

    const removed = await app.inject({
      method: "DELETE",
      url: "/v1/suppressions/acme.com",
      headers: HEADERS,
    });
    expect(removed.statusCode).toBe(200);
    const again = await app.inject({
      method: "DELETE",
      url: "/v1/suppressions/acme.com",
      headers: HEADERS,
    });
    expect(again.statusCode).toBe(404);
  });
});

describe("GET /metrics", () => {
  it("is scrapeable without an API key", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({ method: "GET", url: "/metrics" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/plain");
    expect(response.body).toContain("leadgen_test");
  });
});
