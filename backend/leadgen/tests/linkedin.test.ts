import { describe, expect, it } from "vitest";
import {
  findLinkedInCompanyUrl,
  linkedInMatchesCompany,
  normalizeLinkedInCompanyUrl,
} from "../src/lib/enrich/linkedin.js";

describe("normalizeLinkedInCompanyUrl", () => {
  it("normalizes company URLs", () => {
    expect(normalizeLinkedInCompanyUrl("https://linkedin.com/company/acme")).toBe(
      "https://www.linkedin.com/company/acme",
    );
    expect(normalizeLinkedInCompanyUrl("https://www.linkedin.com/company/acme-ai/?trk=x")).toBe(
      "https://www.linkedin.com/company/acme-ai",
    );
    expect(normalizeLinkedInCompanyUrl("linkedin.com/company/acme/about/")).toBe(
      "https://www.linkedin.com/company/acme",
    );
  });

  it("ignores personal, school and job links", () => {
    expect(normalizeLinkedInCompanyUrl("https://www.linkedin.com/in/jane-doe")).toBeNull();
    expect(normalizeLinkedInCompanyUrl("https://www.linkedin.com/school/stanford")).toBeNull();
    expect(normalizeLinkedInCompanyUrl("https://www.linkedin.com/jobs/view/123")).toBeNull();
    expect(normalizeLinkedInCompanyUrl("https://example.com/company/acme")).toBeNull();
  });
});

describe("findLinkedInCompanyUrl", () => {
  it("finds the company link and skips personal ones", () => {
    const html = `
      <a href="https://www.linkedin.com/in/jane-doe">Jane</a>
      <a href="https://www.linkedin.com/company/acme-ai">Acme</a>`;
    expect(findLinkedInCompanyUrl(html, "https://acme.com")).toBe(
      "https://www.linkedin.com/company/acme-ai",
    );
  });

  it("returns null when only personal links exist", () => {
    const html = `<a href="https://www.linkedin.com/in/jane-doe">Jane</a>`;
    expect(findLinkedInCompanyUrl(html, "https://acme.com")).toBeNull();
  });
});

describe("linkedInMatchesCompany", () => {
  it("only trusts article LinkedIn links that match the company", () => {
    expect(
      linkedInMatchesCompany("https://www.linkedin.com/company/comifyofficial", "Comify"),
    ).toBe(true);
    expect(
      linkedInMatchesCompany("https://www.linkedin.com/company/entrackr", "Hesper AI"),
    ).toBe(false);
    expect(linkedInMatchesCompany("https://www.linkedin.com/company/acme-ai", "Acme AI")).toBe(
      true,
    );
  });
});
