import { describe, expect, it } from "vitest";
import {
  buildLadder,
  confidenceFor,
  effectiveStatus,
  needsContact,
} from "../src/lib/email/tiers.js";

const base = { firstName: "Jane", lastName: "Doe", domain: "acme.com" };

describe("buildLadder", () => {
  it("puts a published founder address first as site_founder", () => {
    const ladder = buildLadder({
      ...base,
      founderAddresses: ["jane@acme.com"],
    });
    expect(ladder[0]).toMatchObject({
      email: "jane@acme.com",
      tier: "site_founder",
      isFounder: true,
      flagged: false,
    });
  });

  it("never returns support addresses", () => {
    const ladder = buildLadder({
      ...base,
      founderAddresses: ["support@acme.com", "help@acme.com", "jane@acme.com"],
    });
    expect(ladder.some((c) => c.email.startsWith("support@"))).toBe(false);
    expect(ladder.some((c) => c.email.startsWith("help@"))).toBe(false);
  });

  it("uses the domain's stored format for site_pattern", () => {
    const ladder = buildLadder({
      ...base,
      domainPattern: { pattern: "first.last", evidenceCount: 3 },
    });
    const pattern = ladder.find((c) => c.tier === "site_pattern");
    expect(pattern?.email).toBe("jane.doe@acme.com");
    expect(pattern?.pattern).toBe("first.last");
  });

  it("infers the format from addresses seen on the site", () => {
    const ladder = buildLadder({ ...base, siteAddresses: ["j.doe@acme.com"] });
    expect(ladder.find((c) => c.tier === "site_pattern")?.email).toBe("j.doe@acme.com");
  });

  it("stores generic mailboxes flagged, never as the founder's address", () => {
    const ladder = buildLadder(base);
    const generic = ladder.filter((c) => c.tier === "generic");
    expect(generic.map((c) => c.email).sort()).toEqual(["hello@acme.com", "info@acme.com"]);
    for (const c of generic) {
      expect(c.flagged).toBe(true);
      expect(c.isFounder).toBe(false);
    }
  });

  it("always flags guessed addresses", () => {
    const ladder = buildLadder(base);
    const guesses = ladder.filter((c) => c.tier === "guess");
    expect(guesses.length).toBeGreaterThan(0);
    for (const c of guesses) expect(c.flagged).toBe(true);
  });

  it("ranks by tier before confidence (dedupe keeps the higher tier)", () => {
    const ladder = buildLadder({
      ...base,
      founderAddresses: ["jane@acme.com"],
      domainPattern: { pattern: "first.last", evidenceCount: 5 },
    });
    // jane@ is both a published founder address and the bare-first guess:
    // it appears once, as site_founder. jane.doe@ likewise collapses into the
    // site_pattern rung.
    expect(ladder.map((c) => c.tier)).toEqual([
      "site_founder",
      "site_pattern",
      "generic",
      "generic",
    ]);
    expect(ladder[0]).toMatchObject({ email: "jane@acme.com", flagged: false, isGuess: false });
  });

  it("needs contact when the best rung is generic/guess", () => {
    const ladder = buildLadder(base);
    expect(needsContact(ladder[0] ?? null)).toBe(true);
    const withFounder = buildLadder({ ...base, founderAddresses: ["jane@acme.com"] });
    expect(needsContact(withFounder[0] ?? null)).toBe(false);
  });
});

describe("confidenceFor", () => {
  it("ranks site_founder above site_pattern above generic", () => {
    expect(confidenceFor("site_founder")).toBeGreaterThan(confidenceFor("site_pattern"));
    expect(confidenceFor("site_pattern")).toBeGreaterThan(confidenceFor("generic"));
  });

  it("adds evidence for patterns and verification", () => {
    const plain = confidenceFor("site_pattern");
    expect(confidenceFor("site_pattern", { patternEvidence: 2 })).toBeGreaterThan(plain);
    expect(confidenceFor("site_pattern", { verification: "invalid" })).toBeLessThan(plain);
  });

  it("caps catch-all confidence", () => {
    expect(confidenceFor("site_founder", { verification: "valid", catchAll: true })).toBeLessThanOrEqual(0.45);
  });

  it("stays within 0..1", () => {
    for (const tier of ["site_founder", "site_pattern", "generic", "guess"] as const) {
      const value = confidenceFor(tier, { patternEvidence: 99, verification: "valid" });
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});

describe("effectiveStatus", () => {
  it("never returns valid for a catch-all domain", () => {
    expect(effectiveStatus("valid", true)).toBe("risky");
    expect(effectiveStatus("valid", false)).toBe("valid");
    expect(effectiveStatus("greylisted", true)).toBe("greylisted");
  });
});
