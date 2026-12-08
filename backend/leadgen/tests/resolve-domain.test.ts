import { describe, expect, it } from "vitest";
import { resolveCompanyDomain } from "../src/lib/resolve/resolve.js";
import type { HttpGetter } from "../src/lib/resolve/resolve.js";
import {
  homepageMentionsCompany,
  parseHomepageMeta,
} from "../src/lib/resolve/verify-domain.js";
import type { SearchProvider } from "../src/lib/resolve/search-provider.js";
import { MemoryStage6Store } from "./helpers/memory-stage6-store.js";

const ARTICLE_URL = "https://news.test/acme-raises";
const HOMEPAGE = "https://acme.com/";

function setup() {
  const store = new MemoryStage6Store();
  store.companies.set("c1", {
    id: "c1",
    name: "Acme AI",
    domain: null,
    registrableDomain: null,
    linkedinUrl: null,
    round: null,
    sourceUrl: ARTICLE_URL,
    status: "new",
    skipReason: null,
    failureReason: null,
  });
  const pages = new Map<string, { status: number; body: string }>();
  const fetched: string[] = [];
  const http: HttpGetter = {
    get: async (url) => {
      fetched.push(url);
      return pages.get(url) ?? { status: 404, body: "" };
    },
  };
  return { store, http, pages, fetched };
}

const articleWithLink = `<p>Acme raised money.</p>
  <a href="https://www.acme.com/about">Acme</a>
  <a href="https://twitter.com/acme">Twitter</a>`;

describe("homepageMentionsCompany", () => {
  it("ignores stop words so 'The Sweet Change' does not match any page", () => {
    const info = parseHomepageMeta("<title>RetailX by Inc42 - a brand residency</title>");
    expect(homepageMentionsCompany("The Sweet Change", info)).toBe(false);
  });

  it("matches on the distinctive token", () => {
    expect(
      homepageMentionsCompany("Acme AI", parseHomepageMeta("<title>Acme - compliance</title>")),
    ).toBe(true);
    expect(
      homepageMentionsCompany(
        "T. Rowe Price",
        parseHomepageMeta("<title>T. Rowe Price | Investment Management</title>"),
      ),
    ).toBe(true);
    expect(
      homepageMentionsCompany("Isomorphic Labs", parseHomepageMeta("<title>Isomorphic</title>")),
    ).toBe(true);
  });
});

describe("resolveCompanyDomain", () => {
  it("resolves a domain whose homepage mentions the company", async () => {
    const { store, http, pages } = setup();
    pages.set(ARTICLE_URL, { status: 200, body: articleWithLink });
    pages.set(HOMEPAGE, {
      status: 200,
      body: `<title>Acme AI - compliance automation</title>
        <meta name="description" content="Acme AI builds compliance software.">`,
    });

    const outcome = await resolveCompanyDomain({ store, http }, "c1", { isLastAttempt: true });

    expect(outcome).toEqual({ status: "resolved", domain: "acme.com" });
    expect(store.companies.get("c1")).toMatchObject({
      domain: "acme.com",
      registrableDomain: "acme.com",
      status: "domain_resolved",
    });
    expect(store.steps()).toContain("resolve.verified");
    expect(store.steps()).toContain("resolve.verify_homepage");
  });

  it("retries mismatched homepages, then fails with a reason", async () => {
    const { store, http, pages } = setup();
    pages.set(ARTICLE_URL, { status: 200, body: articleWithLink });
    pages.set(HOMEPAGE, { status: 200, body: "<title>Totally Different Co</title>" });

    const retry = await resolveCompanyDomain({ store, http }, "c1", { isLastAttempt: false });
    expect(retry.status).toBe("retry");
    expect(store.companies.get("c1")?.status).toBe("new");

    const failed = await resolveCompanyDomain({ store, http }, "c1", { isLastAttempt: true });
    expect(failed.status).toBe("failed");
    expect(store.companies.get("c1")?.status).toBe("failed");
    expect(store.companies.get("c1")?.failureReason).toMatch(/did not mention Acme AI/);
  });

  it("uses no_domain only after retries, when nothing exists", async () => {
    const { store, http, pages } = setup();
    pages.set(ARTICLE_URL, { status: 200, body: "<p>No links at all.</p>" });
    // A name with no usable tokens produces no name-based candidates either.
    const company = store.companies.get("c1");
    if (company) company.name = "X";

    const retry = await resolveCompanyDomain({ store, http }, "c1", { isLastAttempt: false });
    expect(retry.status).toBe("retry");
    expect(store.companies.get("c1")?.skipReason).toBeNull();

    const skipped = await resolveCompanyDomain({ store, http }, "c1", { isLastAttempt: true });
    expect(skipped).toEqual({ status: "skipped", reason: "no_domain" });
    expect(store.companies.get("c1")).toMatchObject({
      status: "skipped",
      skipReason: "no_domain",
    });
  });

  it("falls back to the search provider when the article has no links", async () => {
    const { store, http, pages } = setup();
    pages.set(ARTICLE_URL, { status: 200, body: "<p>No links.</p>" });
    pages.set(HOMEPAGE, { status: 200, body: "<title>Acme AI</title>" });
    const queries: string[] = [];
    const search: SearchProvider = {
      name: "fake-search",
      search: async (query) => {
        queries.push(query);
        return ["https://www.acme.com", "https://linkedin.com/company/acme"];
      },
    };

    const outcome = await resolveCompanyDomain({ store, http, search }, "c1", {
      isLastAttempt: true,
    });

    expect(outcome).toEqual({ status: "resolved", domain: "acme.com" });
    expect(queries[0]).toContain("Acme AI");
    // Known non-company hosts from search results are never probed.
    expect(store.steps()).toContain("resolve.search");
  });

  it("prefers search results over article links", async () => {
    const { store, http, pages, fetched } = setup();
    pages.set(ARTICLE_URL, {
      status: 200,
      body: `<a href="https://other.com">Other</a>`,
    });
    pages.set(HOMEPAGE, { status: 200, body: "<title>Acme AI</title>" });
    const search: SearchProvider = {
      name: "fake-search",
      search: async () => ["https://www.acme.com"],
    };

    const outcome = await resolveCompanyDomain({ store, http, search }, "c1", {
      isLastAttempt: true,
    });
    expect(outcome).toEqual({ status: "resolved", domain: "acme.com" });
    // The article was not needed at all.
    expect(fetched).not.toContain(ARTICLE_URL);
  });

  it("degrades to article links when search fails", async () => {
    const { store, http, pages } = setup();
    pages.set(ARTICLE_URL, { status: 200, body: "<p>No links.</p>" });
    const search: SearchProvider = {
      name: "fake-search",
      search: async () => {
        throw new Error("quota exceeded");
      },
    };

    const retry = await resolveCompanyDomain({ store, http, search }, "c1", {
      isLastAttempt: false,
    });
    expect(retry.status).toBe("retry");
    expect(store.traces.some((t) => t.step === "resolve.search" && t.outcome === "error")).toBe(true);

    const skipped = await resolveCompanyDomain({ store, http, search }, "c1", {
      isLastAttempt: true,
    });
    // Name-based candidates still existed, so this is a failure, not no_domain.
    expect(skipped.status).toBe("failed");
    expect(store.companies.get("c1")?.failureReason).toMatch(/did not mention/);
  });

  it("returns early when the company already has a domain", async () => {
    const { store, http } = setup();
    await store.updateCompany("c1", { domain: "existing.com" });
    const outcome = await resolveCompanyDomain({ store, http }, "c1", { isLastAttempt: true });
    expect(outcome).toEqual({ status: "resolved", domain: "existing.com" });
    expect(store.steps()).toContain("resolve.already_resolved");
  });

  it("fails for a missing company", async () => {
    const { store, http } = setup();
    expect(await resolveCompanyDomain({ store, http }, "nope", { isLastAttempt: true })).toEqual({
      status: "failed",
      reason: "company not found",
    });
  });

  it("never probes a suppressed candidate domain", async () => {
    const { store, http, pages, fetched } = setup();
    pages.set(ARTICLE_URL, { status: 200, body: articleWithLink });
    // Suppress every acme.* candidate (links and name guesses alike).
    const suppression = { isSuppressed: async (value: string) => value.startsWith("acme.") };

    const outcome = await resolveCompanyDomain({ store, http, suppression }, "c1", {
      isLastAttempt: true,
    });

    expect(outcome.status).toBe("failed");
    expect(outcome.status === "failed" ? outcome.reason : "").toMatch(/suppressed/);
    expect(fetched).not.toContain("https://acme.com/");
    expect(store.traces.some((trace) => trace.outcome === "suppressed")).toBe(true);
  });
});
