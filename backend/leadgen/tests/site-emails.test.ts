import { describe, expect, it } from "vitest";
import { classifyAddress, extractEmails } from "../src/lib/enrich/emails.js";
import { inferSitePattern } from "../src/lib/enrich/pattern.js";

describe("extractEmails", () => {
  it("finds mailto and plain addresses, deduped and lowercased", () => {
    const html = `
      <a href="mailto:Jane.Doe@Acme.com">Jane</a>
      <p>hello@acme.com or hello@acme.com</p>
      <img src="logo@2x.png">`;
    expect(extractEmails(html).sort()).toEqual(["hello@acme.com", "jane.doe@acme.com"]);
  });

  it("drops asset filenames and placeholder domains", () => {
    expect(extractEmails("icon@2x.png user@example.com real@acme.io")).toEqual(["real@acme.io"]);
  });
});

describe("classifyAddress", () => {
  const founders = [{ firstName: "Jane", lastName: "Doe" }];

  it("classifies founder, generic, support and personal", () => {
    expect(classifyAddress("jane.doe@acme.com", founders)).toBe("founder");
    expect(classifyAddress("janedoe@acme.com", founders)).toBe("founder");
    expect(classifyAddress("hello@acme.com", founders)).toBe("generic");
    expect(classifyAddress("press@acme.com", founders)).toBe("generic");
    expect(classifyAddress("support@acme.com", founders)).toBe("support");
    expect(classifyAddress("help@acme.com", founders)).toBe("support");
    expect(classifyAddress("john.smith@acme.com", founders)).toBe("personal");
  });

  it("treats prefixed and suffixed role mailboxes as generic", () => {
    expect(classifyAddress("refunds@acme.com", founders)).toBe("generic");
    expect(classifyAddress("payments@acme.com", founders)).toBe("generic");
    expect(classifyAddress("grievance@acme.com", founders)).toBe("generic");
    expect(classifyAddress("loansupport@acme.com", founders)).toBe("generic");
  });
});

describe("inferSitePattern", () => {
  it("uses founder names first", () => {
    expect(
      inferSitePattern(["jane.doe@acme.com", "john.smith@acme.com"], [
        { firstName: "Jane", lastName: "Doe" },
      ]),
    ).toEqual({ format: "first.last", evidence: 2 });
  });

  it("falls back to the local part shape", () => {
    expect(inferSitePattern(["jane@acme.com"], [])).toEqual({ format: "first", evidence: 1 });
    expect(inferSitePattern(["jane_doe@acme.com"], [])).toEqual({
      format: "first_last",
      evidence: 1,
    });
  });

  it("ignores addresses outside the company domain", () => {
    expect(
      inferSitePattern(["jane.doe@vendor.com", "jane_doe@acme.com"], [], "acme.com"),
    ).toEqual({ format: "first_last", evidence: 1 });
  });

  it("returns null without evidence", () => {
    expect(inferSitePattern([], [])).toBeNull();
  });
});
