// End-to-end on fixtures: RSS -> discover -> resolve-domain -> enrich-company
// -> guess-emails -> company contact status. No network, no database.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runDiscover } from "../src/lib/discover/discover.js";
import type {
  DiscoverStore,
  ScrapeRunInput,
  UpsertCompanyInput,
} from "../src/lib/discover/discover.js";
import { ChainExtractor } from "../src/lib/extract/chain.js";
import { RssSource } from "../src/sources/rss.js";
import { resolveCompanyDomain } from "../src/lib/resolve/resolve.js";
import { enrichCompany } from "../src/lib/enrich/enrich.js";
import type { GuessEmailsPayload } from "../src/lib/enrich/enrich.js";
import { EmailGuessService } from "../src/lib/email/email-guess-service.js";
import { VerificationQueue } from "../src/lib/email/queue.js";
import { finalizeCompanyContact } from "../src/lib/email/company-contact.js";
import type { Verifier } from "../src/lib/email/types.js";
import { MemoryStage6Store } from "./helpers/memory-stage6-store.js";
import { MemoryEmailGuessStore } from "./helpers/memory-store.js";

const rssFixture = readFileSync(
  new URL("./fixtures/rss/techcrunch.xml", import.meta.url),
  "utf8",
);

class MemoryDiscoverStore implements DiscoverStore {
  companies: Array<{ id: string; name: string; domain: string | null }> = [];
  runs: ScrapeRunInput[] = [];

  async lastRunAt(): Promise<Date | null> {
    return null;
  }

  async upsertCompany(input: UpsertCompanyInput) {
    const existing = this.companies.find((company) => company.name === input.name);
    if (existing) return { id: existing.id, created: false };
    const row = {
      id: `c-${this.companies.length + 1}`,
      name: input.name,
      domain: input.domain ?? null,
    };
    this.companies.push(row);
    return { id: row.id, created: true };
  }

  async recordScrapeRun(run: ScrapeRunInput): Promise<void> {
    this.runs.push(run);
  }

  async recordEvent(): Promise<void> {
    // skips are asserted in discover's own test
  }
}

const fakeFoundersLlm = {
  enabled: true,
  extractFounders: async ({ text }: { text: string }) => ({
    founders: text.includes("Jane Doe")
      ? [
          {
            name: "Jane Doe",
            title: "Co-founder & CEO",
            evidence_snippet: "Jane Doe is the co-founder and CEO",
          },
          { name: "Rob Lee", title: "Advisor", evidence_snippet: "Rob Lee advises" },
        ]
      : [],
  }),
};

describe("end-to-end on fixtures", () => {
  it("turns a funding article into an enriched founder contact", async () => {
    // 1. discover from the RSS fixture.
    const rss = new RssSource({
      name: "techcrunch.com",
      feedUrl: "https://techcrunch.com/category/venture/feed/",
      fetchText: async () => rssFixture,
    });
    const items = await rss.fetchNew(new Date(0));
    const articleUrl = items[0]?.url ?? "";
    expect(articleUrl).toContain("acme-ai-raises");

    const discoverStore = new MemoryDiscoverStore();
    const discoverResult = await runDiscover({
      sources: [rss],
      extractor: new ChainExtractor(),
      fetchArticleText: async () => null,
      store: discoverStore,
      now: () => new Date("2026-12-07T00:00:00Z"),
    });
    expect(discoverResult.companiesNew).toBe(1);
    expect(discoverResult.skipped[0]?.reason).toBe("not_funding_news");
    const company = discoverStore.companies[0];
    expect(company?.name).toBe("Acme AI");
    if (!company) throw new Error("discover upserted no company");

    // 2. resolve-domain from the recorded article page.
    const stage6 = new MemoryStage6Store();
    stage6.companies.set(company.id, {
      id: company.id,
      name: company.name,
      domain: null,
      registrableDomain: null,
      linkedinUrl: null,
      round: "series a",
      sourceUrl: articleUrl,
      status: "new",
      skipReason: null,
      failureReason: null,
    });
    const pages = new Map<string, string>([
      [articleUrl, `<p>Acme AI raised $12M.</p><a href="https://acme.com">Acme AI</a>`],
      [
        "https://acme.com/",
        `<title>Acme AI - compliance automation</title>
         <meta name="description" content="Acme AI builds compliance software.">`,
      ],
      [
        "https://acme.com/team",
        `<main><h1>Team</h1>
         <p>Jane Doe is the co-founder and CEO of Acme AI.</p>
         <p>Contact: jane.doe@acme.com or hello@acme.com</p>
         <a href="https://www.linkedin.com/company/acme-ai">LinkedIn</a></main>`,
      ],
    ]);
    const http = {
      get: async (url: string) => {
        const body = pages.get(url);
        return body === undefined ? { status: 404, body: "" } : { status: 200, body };
      },
    };

    expect(
      await resolveCompanyDomain({ store: stage6, http }, company.id, { isLastAttempt: true }),
    ).toEqual({ status: "resolved", domain: "acme.com" });

    // 3. enrich-company: founders, LinkedIn, emails.
    const enqueued: GuessEmailsPayload[] = [];
    const enrichOutcome = await enrichCompany(
      {
        store: stage6,
        http,
        llm: fakeFoundersLlm,
        enqueueGuessEmails: async (payload) => {
          enqueued.push(payload);
        },
      },
      company.id,
      { isLastAttempt: true },
    );
    expect(enrichOutcome).toMatchObject({ status: "enriched", founders: 1 });
    expect(enqueued).toEqual([{ firstName: "Jane", lastName: "Doe", domain: "acme.com" }]);
    expect(stage6.companies.get(company.id)).toMatchObject({
      linkedinUrl: "https://www.linkedin.com/company/acme-ai",
    });

    // 4. guess-emails (stage 2/3 library) + company contact status.
    const guessStore = new MemoryEmailGuessStore();
    guessStore.suppressed.add("hello@acme.com"); // never probed
    guessStore.contexts.set("acme.com", {
      companyId: company.id,
      founders: [{ id: "f1", firstName: "Jane", lastName: "Doe", title: "CEO" }],
      founderAddresses: [],
      siteAddresses: [],
      domainPattern: { pattern: "first.last", evidenceCount: 3 },
    });
    const verificationQueue = new VerificationQueue();
    const verifier: Verifier = {
      name: "fake",
      verify: async (email) =>
        email === "jane.doe@acme.com"
          ? { status: "valid", detail: "accepted" }
          : { status: "invalid", detail: "rejected" },
    };

    const contactUpdates: string[] = [];
    const contactEvents: Array<{ detail?: Record<string, unknown> | null }> = [];
    const contactStore = {
      getCompanyByDomain: async () => ({ id: company.id, name: "Acme AI" }),
      getFounderEmailsForDomain: async () =>
        [...guessStore.emails.values()].map((entry) => ({
          email: entry.email,
          tier: entry.tier,
          status: entry.status,
        })),
      getFoundersForCompany: async () => [{ firstName: "Jane", lastName: "Doe" }],
      updateCompanyStatus: async (_id: string, status: "enriched" | "needs_contact") => {
        contactUpdates.push(status);
      },
      recordEvent: async (event: { detail?: Record<string, unknown> | null }) => {
        contactEvents.push(event);
      },
    };

    const service = new EmailGuessService({
      store: guessStore,
      verifier,
      queue: verificationQueue,
      onVerified: async ({ domain }) => {
        await finalizeCompanyContact(contactStore, domain);
      },
    });
    const payload = enqueued[0];
    if (!payload) throw new Error("enrich enqueued no founder");
    const guess = await service.submit(payload);
    expect(guess.candidates[0]).toMatchObject({
      email: "jane.doe@acme.com",
      tier: "site_pattern",
    });
    await verificationQueue.idle();

    expect(contactUpdates).toEqual(["enriched"]);
    expect(contactEvents[0]?.detail).toMatchObject({
      status: "enriched",
      founders: ["Jane Doe"],
      verifiedEmail: "jane.doe@acme.com",
    });
    // The suppressed address was never probed.
    expect(guessStore.emails.has("hello@acme.com")).toBe(false);
    expect(guessStore.emails.get("jane.doe@acme.com")).toMatchObject({
      status: "valid",
      tier: "site_pattern",
    });
  });

  it("falls back to needs_contact when no founder address verifies", async () => {
    const guessStore = new MemoryEmailGuessStore();
    guessStore.contexts.set("acme.com", {
      companyId: "c1",
      founders: [],
      founderAddresses: [],
      siteAddresses: [],
      domainPattern: { pattern: "first.last", evidenceCount: 1 },
    });
    const verificationQueue = new VerificationQueue();
    const alwaysInvalid: Verifier = {
      name: "fake",
      verify: async () => ({ status: "invalid", detail: "rejected" }),
    };
    let contactStatus = "";
    const contactStore = {
      getCompanyByDomain: async () => ({ id: "c1", name: "Acme AI" }),
      getFounderEmailsForDomain: async () =>
        [...guessStore.emails.values()].map((entry) => ({
          email: entry.email,
          tier: entry.tier,
          status: entry.status,
        })),
      getFoundersForCompany: async () => [{ firstName: "Jane", lastName: "Doe" }],
      updateCompanyStatus: async (_id: string, status: "enriched" | "needs_contact") => {
        contactStatus = status;
      },
    };
    const service = new EmailGuessService({
      store: guessStore,
      verifier: alwaysInvalid,
      queue: verificationQueue,
      onVerified: async ({ domain }) => {
        await finalizeCompanyContact(contactStore, domain);
      },
    });

    await service.submit({ firstName: "Jane", lastName: "Doe", domain: "acme.com" });
    await verificationQueue.idle();

    expect(contactStatus).toBe("needs_contact");
    expect([...guessStore.emails.values()].every((entry) => entry.status === "invalid")).toBe(true);
  });
});
