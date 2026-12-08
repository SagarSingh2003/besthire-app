import { describe, expect, it } from "vitest";
import { enrichCompany, isCompanyName } from "../src/lib/enrich/enrich.js";
import type { GuessEmailsPayload } from "../src/lib/enrich/enrich.js";
import type { HttpGetter } from "../src/lib/resolve/resolve.js";
import type { FoundersLlmExtraction } from "../src/lib/extract/llm.js";
import { MemoryStage6Store } from "./helpers/memory-stage6-store.js";

const ARTICLE_URL = "https://news.test/acme-raises";

const teamHtml = `
<html><body>
  <header>
    <a href="https://www.linkedin.com/in/jane-doe">Jane on LinkedIn</a>
    <a href="https://www.linkedin.com/company/acme-ai">Acme on LinkedIn</a>
  </header>
  <main>
    <h1>Our team</h1>
    <p>Jane Doe is the co-founder and CEO of Acme.</p>
    <p>Reach us: jane.doe@acme.com, hello@acme.com, support@acme.com, john.smith@acme.com</p>
  </main>
  <footer>Acme Software Inc.</footer>
</body></html>`;

const homeHtml = `<title>Acme - developer tools</title>
  <p>We build developer tools and software.</p>`;

function setup(input: { pages?: Record<string, string>; round?: string | null } = {}) {
  const store = new MemoryStage6Store();
  store.companies.set("c1", {
    id: "c1",
    name: "Acme",
    domain: "acme.com",
    registrableDomain: "acme.com",
    linkedinUrl: null,
    round: input.round ?? null,
    sourceUrl: ARTICLE_URL,
    status: "domain_resolved",
    skipReason: null,
    failureReason: null,
  });
  const pages = new Map(Object.entries(input.pages ?? {}));
  const fetched: string[] = [];
  const http: HttpGetter = {
    get: async (url) => {
      fetched.push(url);
      const body = pages.get(url);
      return body === undefined ? { status: 404, body: "" } : { status: 200, body };
    },
  };
  const enqueued: GuessEmailsPayload[] = [];
  const enqueueGuessEmails = async (payload: GuessEmailsPayload) => {
    enqueued.push(payload);
  };
  return { store, http, fetched, enqueued, enqueueGuessEmails };
}

const fakeLlm = (result: FoundersLlmExtraction) => ({
  enabled: true,
  extractFounders: async () => result,
});

const happyLlm = fakeLlm({
  founders: [
    {
      name: "Jane Doe",
      title: "Co-founder & CEO",
      evidence_snippet: "Jane Doe is the co-founder and CEO",
    },
    { name: "Ghost Person", title: "Founder", evidence_snippet: "Ghost Person is a founder" },
    { name: "Rob Lee", title: "Board member", evidence_snippet: "Rob Lee is on the board" },
  ],
});

const happyPages = {
  "https://acme.com/team": teamHtml,
  "https://acme.com/": homeHtml,
  [ARTICLE_URL]: "<p>Acme raised $5M.</p>",
};

describe("enrichCompany", () => {
  it("crawls team pages first, verifies founders, saves emails and enqueues guesses", async () => {
    const { store, http, fetched, enqueued, enqueueGuessEmails } = setup({ pages: happyPages });

    const outcome = await enrichCompany(
      { store, http, llm: happyLlm, enqueueGuessEmails },
      "c1",
      { isLastAttempt: true },
    );

    expect(outcome).toMatchObject({ status: "enriched", founders: 1 });
    // Team/leadership are read before about/contact/homepage.
    expect(fetched.slice(0, 2)).toEqual(["https://acme.com/team", "https://acme.com/leadership"]);
    // LinkedIn is read from links, never fetched.
    expect(fetched.every((url) => !url.includes("linkedin.com"))).toBe(true);
    expect(store.companies.get("c1")).toMatchObject({
      // Final enriched/needs_contact is decided after guess-emails verification.
      status: "domain_resolved",
      linkedinUrl: "https://www.linkedin.com/company/acme-ai",
    });

    const kinds = Object.fromEntries(store.siteEmails.map((e) => [e.email, e.kind]));
    expect(kinds).toEqual({
      "jane.doe@acme.com": "founder",
      "hello@acme.com": "generic",
      "support@acme.com": "support",
      "john.smith@acme.com": "personal",
    });
    expect(store.patterns[0]).toEqual({
      domain: "acme.com",
      pattern: "first.last",
      evidenceCount: 2,
    });
    expect(enqueued).toEqual([{ firstName: "Jane", lastName: "Doe", domain: "acme.com" }]);

    expect(store.steps()).toEqual(
      expect.arrayContaining([
        "enrich.crawl",
        "enrich.linkedin",
        "enrich.founders_llm",
        "enrich.emails",
        "enrich.pattern",
        "enrich.done",
      ]),
    );
  });

  it("keeps only company-domain addresses as site email evidence", async () => {
    const { store, http, enqueueGuessEmails } = setup({
      pages: {
        "https://acme.com/team": `<p>Jane Doe is the co-founder of Acme.</p>
          <p>jane.doe@acme.com · hello@acme.com</p>`,
        "https://acme.com/": homeHtml,
        [ARTICLE_URL]: `<p>Acme raised $5M.</p><p>Reporter: sara@news.test</p>`,
      },
    });

    await enrichCompany(
      { store, http, llm: fakeLlm({ founders: [] }), enqueueGuessEmails },
      "c1",
      { isLastAttempt: true },
    );

    expect(store.siteEmails.map((entry) => entry.email).sort()).toEqual([
      "hello@acme.com",
      "jane.doe@acme.com",
    ]);
  });

  it("follows same-site team links discovered on the homepage", async () => {
    const { store, http, fetched, enqueueGuessEmails } = setup({
      pages: {
        "https://acme.com/": `<a href="/company/team">Our team</a>`,
        "https://acme.com/company/team": `<p>Jane Doe is the co-founder of Acme.</p>`,
      },
    });

    await enrichCompany(
      { store, http, llm: fakeLlm({ founders: [] }), enqueueGuessEmails },
      "c1",
      { isLastAttempt: true },
    );

    expect(fetched).toContain("https://acme.com/company/team");
  });

  it("skips clearly non-software companies before enqueueing anything", async () => {
    const { store, http, enqueued, enqueueGuessEmails } = setup({
      pages: {
        "https://acme.com/": "<title>Agency</title><p>We are a staffing agency for hotels.</p>",
      },
    });

    const outcome = await enrichCompany(
      { store, http, enqueueGuessEmails },
      "c1",
      { isLastAttempt: true },
    );

    expect(outcome).toEqual({ status: "skipped", reason: "not_software" });
    expect(store.companies.get("c1")?.skipReason).toBe("not_software");
    expect(enqueued).toHaveLength(0);
  });

  it("forces past the not_software filter", async () => {
    const { store, http, enqueueGuessEmails } = setup({
      pages: {
        "https://acme.com/": "<title>Agency</title><p>We are a staffing agency for hotels.</p>",
      },
    });
    const outcome = await enrichCompany(
      { store, http, enqueueGuessEmails },
      "c1",
      { isLastAttempt: true, force: true },
    );
    expect(outcome.status).toBe("enriched");
  });

  it("skips late-stage companies unless includeLarge is set", async () => {
    const { store, http, enqueueGuessEmails } = setup({
      pages: { "https://acme.com/": homeHtml },
      round: "Series D",
    });

    const skipped = await enrichCompany(
      { store, http, enqueueGuessEmails },
      "c1",
      { isLastAttempt: true },
    );
    expect(skipped).toEqual({ status: "skipped", reason: "too_large" });

    const forced = await enrichCompany(
      { store, http, enqueueGuessEmails },
      "c1",
      { isLastAttempt: true, includeLarge: true },
    );
    expect(forced.status).toBe("enriched");
  });

  it("falls back to founders named in the article when the site names none", async () => {
    const { store, http, enqueued, enqueueGuessEmails } = setup({
      pages: {
        "https://acme.com/": homeHtml,
        [ARTICLE_URL]:
          "<p>Acme founders Priya Nair and Arjun Mehta said the round funds hiring.</p>",
      },
    });

    const outcome = await enrichCompany(
      { store, http, llm: fakeLlm({ founders: [] }), enqueueGuessEmails },
      "c1",
      { isLastAttempt: true },
    );

    expect(outcome).toMatchObject({ status: "enriched", founders: 2 });
    expect(enqueued.map((p) => p.firstName).sort()).toEqual(["Arjun", "Priya"]);
    expect(store.steps()).toContain("enrich.founders_article");
  });

  it("retries when no page is reachable, then fails on the last attempt", async () => {
    const { store, http, enqueueGuessEmails } = setup();

    const retry = await enrichCompany(
      { store, http, enqueueGuessEmails },
      "c1",
      { isLastAttempt: false },
    );
    expect(retry.status).toBe("retry");

    const failed = await enrichCompany(
      { store, http, enqueueGuessEmails },
      "c1",
      { isLastAttempt: true },
    );
    expect(failed.status).toBe("failed");
    expect(store.companies.get("c1")?.status).toBe("failed");
    expect(store.companies.get("c1")?.failureReason).toMatch(/no page reachable/);
  });

  it("does not mark anything skipped on extraction failure", async () => {
    const { store, http, enqueueGuessEmails } = setup({ pages: happyPages });
    const failingLlm = {
      enabled: true,
      extractFounders: async () => {
        throw new Error("LLM down");
      },
    };

    await expect(
      enrichCompany(
        { store, http, llm: failingLlm, enqueueGuessEmails },
        "c1",
        { isLastAttempt: false },
      ),
    ).rejects.toThrow("LLM down");

    expect(store.companies.get("c1")?.skipReason).toBeNull();
    expect(store.companies.get("c1")?.status).toBe("domain_resolved");
    expect(store.steps()).toContain("enrich.founders_llm");
  });

  it("never crawls a suppressed domain", async () => {
    const { store, http, fetched, enqueueGuessEmails } = setup({ pages: happyPages });
    const outcome = await enrichCompany(
      {
        store,
        http,
        enqueueGuessEmails,
        suppression: { isSuppressed: async () => true },
      },
      "c1",
      { isLastAttempt: true },
    );
    expect(outcome).toEqual({ status: "failed", reason: "domain suppressed" });
    expect(fetched).toEqual([]);
  });

  it("ignores the publisher's LinkedIn from the article page", async () => {
    const { store, http, enqueueGuessEmails } = setup({
      pages: {
        "https://acme.com/": homeHtml,
        [ARTICLE_URL]: `<p>Acme raised.</p>
          <a href="https://www.linkedin.com/company/newspublisher">Publisher</a>`,
      },
    });
    await enrichCompany({ store, http, enqueueGuessEmails }, "c1", { isLastAttempt: true });
    expect(store.companies.get("c1")?.linkedinUrl).toBeNull();
  });

  it("never lets the company itself count as a founder", async () => {
    expect(isCompanyName("Algorithmic Biologics Pvt", "Algorithmic Biologics")).toBe(true);
    expect(isCompanyName("Jane Doe", "Algorithmic Biologics")).toBe(false);

    const { store, http, enqueued, enqueueGuessEmails } = setup({
      pages: {
        "https://acme.com/team": `<p>Acme Doe is the founder of Acme.</p>`,
        "https://acme.com/": homeHtml,
      },
    });
    await enrichCompany(
      {
        store,
        http,
        enqueueGuessEmails,
        llm: {
          enabled: true,
          extractFounders: async () => ({
            founders: [
              {
                name: "Acme Doe",
                title: "Founder",
                evidence_snippet: "Acme Doe is the founder",
              },
            ],
          }),
        },
      },
      "c1",
      { isLastAttempt: true },
    );
    expect(enqueued).toHaveLength(0);
    expect(store.steps()).toContain("enrich.founders_cleanup");
  });

  it("mines founders from web search as a last resort", async () => {
    const { store, http, enqueued, enqueueGuessEmails } = setup({
      pages: { "https://acme.com/": homeHtml },
    });
    const outcome = await enrichCompany(
      {
        store,
        http,
        enqueueGuessEmails,
        webSearch: {
          name: "fake-search",
          search: async () => [
            {
              title: "Acme team",
              url: "https://techcrunch.com/acme",
              snippet: "Acme co-founder Jane Doe said the round funds hiring.",
            },
            {
              title: "Acme leadership",
              url: "https://entrackr.com/acme",
              snippet: "CEO Jane Doe leads Acme.",
            },
          ],
        },
      },
      "c1",
      { isLastAttempt: true },
    );
    expect(outcome).toMatchObject({ status: "enriched", founders: 1 });
    expect(enqueued[0]).toMatchObject({ firstName: "Jane", lastName: "Doe" });
    expect(store.steps()).toContain("enrich.founders_search");
  });

  it("reads rendered pages through Firecrawl first, up to the cap", async () => {
    const { store, http, enqueued, enqueueGuessEmails } = setup({
      pages: { "https://acme.com/": homeHtml },
    });
    const read: string[] = [];
    const pageReader = {
      read: async (url: string) => {
        read.push(url);
        if (url.endsWith("/team")) {
          return {
            url,
            text: "Jane Doe is the co-founder and CEO of Acme.",
            links: [],
            provider: "firecrawl" as const,
          };
        }
        return null;
      },
    };
    const outcome = await enrichCompany(
      {
        store,
        http,
        enqueueGuessEmails,
        pageReader,
        maxScrapes: 1,
        llm: {
          enabled: true,
          extractFounders: async ({ text }: { text: string }) =>
            text.includes("Jane Doe")
              ? {
                  founders: [
                    {
                      name: "Jane Doe",
                      title: "CEO",
                      evidence_snippet: "Jane Doe is the co-founder and CEO",
                    },
                  ],
                }
              : { founders: [] },
        },
      },
      "c1",
      { isLastAttempt: true },
    );
    // Only the team page was rendered; the rest fell back to plain HTTP.
    expect(read).toEqual(["https://acme.com/team"]);
    expect(outcome).toMatchObject({ founders: 1 });
    expect(enqueued[0]).toMatchObject({ firstName: "Jane", lastName: "Doe" });
  });

  it("accepts a founder from one scraped search result", async () => {
    const { store, http, enqueued, enqueueGuessEmails } = setup({
      pages: { "https://acme.com/": homeHtml },
    });
    const pageReader = {
      read: async (url: string) =>
        url.startsWith("https://acme.com")
          ? null
          : {
              url,
              text: "Acme was founded by Jane Doe, our CEO.",
              links: [],
              provider: "firecrawl" as const,
            },
    };
    const outcome = await enrichCompany(
      {
        store,
        http,
        enqueueGuessEmails,
        pageReader,
        llm: {
          enabled: true,
          extractFounders: async ({ text }: { text: string }) =>
            text.includes("Jane Doe")
              ? {
                  founders: [
                    { name: "Jane Doe", title: "CEO", evidence_snippet: "founded by Jane Doe" },
                  ],
                }
              : { founders: [] },
        },
        webSearch: {
          name: "fake",
          search: async () => [
            {
              title: "Acme founder",
              url: "https://techcrunch.com/acme",
              snippet: "Acme was founded by Jane Doe",
            },
          ],
        },
      },
      "c1",
      { isLastAttempt: true },
    );
    expect(outcome).toMatchObject({ founders: 1 });
    expect(enqueued[0]).toMatchObject({ firstName: "Jane", lastName: "Doe" });
    expect(store.founders[0]?.evidenceUrl).toBe("https://techcrunch.com/acme");
  });
});
