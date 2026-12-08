import { describe, expect, it } from "vitest";
import {
  detectNotSoftware,
  detectTooLarge,
  evaluateCompanyFilters,
} from "../src/lib/enrich/filters.js";
import {
  foundersFromArticle,
  splitFounderName,
  verifyFounders,
} from "../src/lib/enrich/founders.js";

describe("company filters", () => {
  it("flags public companies", () => {
    expect(
      detectTooLarge({ text: "Acme is publicly traded on the NASDAQ: ACME." }),
    ).toMatchObject({ reason: "too_large" });
  });

  it("flags Series C and later, from the round or the site", () => {
    expect(detectTooLarge({ text: "", round: "Series C" })).toMatchObject({ reason: "too_large" });
    expect(detectTooLarge({ text: "We raised a Series D last year." })).toMatchObject({
      reason: "too_large",
    });
    expect(detectTooLarge({ text: "", round: "Series A" })).toBeNull();
  });

  it("flags hundreds of employees", () => {
    expect(detectTooLarge({ text: "Our team of 450 employees is growing." })).toMatchObject({
      reason: "too_large",
    });
    expect(detectTooLarge({ text: "A team of 12 people." })).toBeNull();
  });

  it("keeps companies when size clues are thin", () => {
    expect(detectTooLarge({ text: "We are a small startup building software." })).toBeNull();
  });

  it("only flags not_software when there is no software signal", () => {
    expect(
      detectNotSoftware("Acme is a recruitment agency placing candidates at hotels."),
    ).toMatchObject({ reason: "not_software" });
    // Unsure: mentions both -> keep.
    expect(
      detectNotSoftware("Acme is an agency that also builds a SaaS platform."),
    ).toBeNull();
    expect(detectNotSoftware("Acme builds developer tools.")).toBeNull();
  });

  it("collects every verdict", () => {
    expect(
      evaluateCompanyFilters({
        text: "Nasdaq: ACME. We are a staffing agency with 300 employees.",
        round: null,
      }),
    ).toHaveLength(2);
  });
});

describe("founder verification", () => {
  const pageText = `
    Our leadership: Jane Doe is the co-founder and CEO of Acme.
    Board member: Robert Lee advises the company.
  `;

  it("keeps only people supported by name AND snippet with a founder title", () => {
    const kept = verifyFounders(
      [
        {
          name: "Jane Doe",
          title: "Co-founder & CEO",
          evidence_snippet: "Jane Doe is the co-founder and CEO",
        },
        // name not in the text
        { name: "Ghost Person", title: "Founder", evidence_snippet: "Ghost Person is a founder" },
        // snippet not in the text
        { name: "Jane Doe", title: "CEO", evidence_snippet: "something nobody wrote" },
        // board member: not a founder
        { name: "Robert Lee", title: "Board member", evidence_snippet: "Robert Lee advises" },
        // duplicate
        {
          name: "Jane Doe",
          title: "CEO",
          evidence_snippet: "Jane Doe is the co-founder and CEO",
        },
      ],
      pageText,
    );
    expect(kept.map((f) => f.name)).toEqual(["Jane Doe"]);
    expect(kept[0]?.source).toBe("site");
  });

  it("drops a CEO title the text does not call a founder", () => {
    const kept = verifyFounders(
      [{ name: "Jane Doe", title: "CEO", evidence_snippet: "Jane Doe leads Acme." }],
      "Jane Doe leads Acme.",
    );
    expect(kept).toEqual([]);
  });

  it("ignores advisor titles even when the text matches", () => {
    const kept = verifyFounders(
      [{ name: "Robert Lee", title: "Advisor", evidence_snippet: "Robert Lee advises" }],
      pageText,
    );
    expect(kept).toEqual([]);
  });

  it("splits names into first/last", () => {
    expect(splitFounderName("Jane Mary Doe")).toEqual({ firstName: "Jane Mary", lastName: "Doe" });
    expect(splitFounderName("Cher")).toEqual({ firstName: "Cher", lastName: "" });
    expect(splitFounderName("  ")).toEqual({ firstName: "", lastName: "" });
  });
});

describe("article founder fallback", () => {
  it("reads founders named in the article", () => {
    const founders = foundersFromArticle(
      "Founders Priya Nair and Arjun Mehta said the round funds hiring. Later, CEO Dana Kim added her view.",
    );
    expect(founders.map((f) => f.name).sort()).toEqual(["Arjun Mehta", "Dana Kim", "Priya Nair"]);
    expect(founders.every((f) => f.source === "article")).toBe(true);
  });

  it("returns nothing when the article names nobody", () => {
    expect(foundersFromArticle("The company raised money from investors.")).toEqual([]);
  });

  it("rejects navigation text posing as founder names", () => {
    const pageJunk =
      "A former LATAM & Media Editor at The Next Web, startup founder and Sciences Po Paris alum. Sign up for our waitlist. Register Now. Most Popular. Vibe-coding startup Anything shuts down.";
    expect(foundersFromArticle(pageJunk)).toEqual([]);
  });

  it("only keeps article founders whose sentence is about the company", () => {
    const text =
      "Acme co-founder Jane Doe said the round funds hiring. NVIDIA CEO Jensen Huang also commented.";
    expect(foundersFromArticle(text, "Acme").map((f) => f.name)).toEqual(["Jane Doe"]);
  });
});
