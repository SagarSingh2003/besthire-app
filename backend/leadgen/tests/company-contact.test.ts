import { describe, expect, it } from "vitest";
import { finalizeCompanyContact } from "../src/lib/email/company-contact.js";
import type { ContactCompanyStore } from "../src/lib/email/company-contact.js";

function makeStore(emails: Array<{ email: string; tier: "site_founder" | "site_pattern" | "generic" | "guess"; status: string }>) {
  const updates: string[] = [];
  const events: Array<{ detail?: Record<string, unknown> | null }> = [];
  const store: ContactCompanyStore = {
    getCompanyByDomain: async () => ({ id: "c1", name: "Acme" }),
    getFounderEmailsForDomain: async () => emails,
    getFoundersForCompany: async () => [{ firstName: "Jane", lastName: "Doe" }],
    updateCompanyStatus: async (_id, status) => {
      updates.push(status);
    },
    recordEvent: async (event) => {
      events.push(event);
    },
  };
  return { store, updates, events };
}

describe("finalizeCompanyContact", () => {
  it("marks the company enriched with a verified site_founder/site_pattern email", async () => {
    const { store, updates, events } = makeStore([
      { email: "hello@acme.com", tier: "generic", status: "valid" },
      { email: "jane@acme.com", tier: "site_pattern", status: "valid" },
    ]);
    const outcome = await finalizeCompanyContact(store, "acme.com");
    expect(outcome).toMatchObject({
      status: "enriched",
      companyId: "c1",
      founders: ["Jane Doe"],
      verifiedEmail: "jane@acme.com",
    });
    expect(updates).toEqual(["enriched"]);
    expect(events[0]?.detail).toMatchObject({ status: "enriched", founders: ["Jane Doe"] });
  });

  it("marks needs_contact with the founders listed when no founder email is verified", async () => {
    const { store, updates, events } = makeStore([
      { email: "hello@acme.com", tier: "generic", status: "valid" },
      { email: "jane@acme.com", tier: "site_pattern", status: "invalid" },
      { email: "jane@acme.com", tier: "guess", status: "valid" },
    ]);
    const outcome = await finalizeCompanyContact(store, "acme.com");
    expect(outcome).toMatchObject({
      status: "needs_contact",
      founders: ["Jane Doe"],
      verifiedEmail: null,
    });
    expect(updates).toEqual(["needs_contact"]);
    expect(events[0]?.detail).toMatchObject({
      status: "needs_contact",
      founders: ["Jane Doe"],
    });
  });

  it("returns needs_contact without side effects for an unknown company", async () => {
    const { store, updates } = makeStore([]);
    store.getCompanyByDomain = async () => null;
    expect(await finalizeCompanyContact(store, "nope.com")).toEqual({
      status: "needs_contact",
      companyId: null,
      founders: [],
      verifiedEmail: null,
    });
    expect(updates).toEqual([]);
  });
});
