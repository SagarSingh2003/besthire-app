import { describe, expect, it } from "vitest";
import {
  classifyPage,
  classifyPageByRule,
  isKnownNonCompanyHost,
  pickCandidateSiteUrl,
} from "../src/lib/discover/wrong-page.js";

const articleUrl = "https://techcrunch.com/2026/12/05/acme-raises/";

describe("known non-company hosts", () => {
  it("matches subdomains too", () => {
    expect(isKnownNonCompanyHost("https://www.linkedin.com/company/acme")).toBe(true);
    expect(isKnownNonCompanyHost("https://jobs.ycombinator.com/x")).toBe(true);
    expect(isKnownNonCompanyHost("https://acme.com")).toBe(false);
  });
});

describe("classifyPageByRule", () => {
  it("flags the article URL itself", () => {
    expect(classifyPageByRule(articleUrl, articleUrl)).toBe("wrong_page");
  });

  it("flags known article/job-board hosts", () => {
    expect(classifyPageByRule("https://www.linkedin.com/company/acme", articleUrl)).toBe(
      "wrong_page",
    );
    expect(classifyPageByRule("https://wellfound.com/company/acme", articleUrl)).toBe("wrong_page");
  });

  it("flags job/career paths", () => {
    expect(classifyPageByRule("https://acme.com/careers", articleUrl)).toBe("wrong_page");
    expect(classifyPageByRule("https://acme.com/jobs/123", articleUrl)).toBe("wrong_page");
  });

  it("is inconclusive for a normal company site", () => {
    expect(classifyPageByRule("https://acme.com", articleUrl)).toBeNull();
  });
});

describe("classifyPage", () => {
  it("defaults inconclusive URLs to company when no model is available", async () => {
    expect(await classifyPage({ url: "https://acme.com", articleUrl, company: "Acme" })).toBe(
      "company",
    );
  });

  it("lets the model label the rest", async () => {
    const classifier = {
      classify: async () => "wrong_page" as const,
    };
    expect(
      await classifyPage({ url: "https://acme.com", articleUrl, company: "Acme" }, { classifier }),
    ).toBe("wrong_page");
  });

  it("never blocks on a classifier failure", async () => {
    const classifier = {
      classify: async () => {
        throw new Error("LLM down");
      },
    };
    expect(
      await classifyPage({ url: "https://acme.com", articleUrl, company: "Acme" }, { classifier }),
    ).toBe("company");
  });
});

describe("pickCandidateSiteUrl", () => {
  it("prefers a link whose anchor is the company name", () => {
    const html = `
      <p>Acme raised a round. <a href="https://www.linkedin.com/company/acme">Acme</a></p>
      <p><a href="https://acme.com">their website</a></p>`;
    expect(pickCandidateSiteUrl("Acme", html, articleUrl)).toBe(
      "https://www.linkedin.com/company/acme",
    );
  });

  it("falls back to a host containing the company name", () => {
    const html = `<a href="https://www.acme.com/about">learn more</a>`;
    expect(pickCandidateSiteUrl("Acme", html, articleUrl)).toBe("https://www.acme.com/about");
  });

  it("returns null when nothing matches", () => {
    expect(pickCandidateSiteUrl("Acme", "<p>no links</p>", articleUrl)).toBeNull();
  });
});
