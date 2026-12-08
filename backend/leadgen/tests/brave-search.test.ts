import { describe, expect, it } from "vitest";
import { asDomainSearchProvider, BraveSearch } from "../src/lib/search/brave.js";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("BraveSearch", () => {
  it("queries the Brave API with the key and parses results", async () => {
    let seenUrl = "";
    let seenToken = "";
    const search = new BraveSearch({
      apiKey: "brave-key",
      fetchImpl: async (input, init) => {
        seenUrl = String(input);
        seenToken = String((init?.headers as Record<string, string>)["x-subscription-token"]);
        return json({
          web: {
            results: [
              {
                title: "Acme raises",
                url: "https://techcrunch.com/acme",
                description: "Acme <strong>co-founder</strong> Jane Doe &amp; team",
              },
              { title: "no url here" },
            ],
          },
        });
      },
    });

    const results = await search.search("acme founder");
    expect(seenUrl).toContain("api.search.brave.com");
    expect(seenUrl).toContain("q=acme+founder");
    expect(seenToken).toBe("brave-key");
    expect(results).toEqual([
      {
        title: "Acme raises",
        url: "https://techcrunch.com/acme",
        snippet: "Acme co-founder Jane Doe & team",
      },
    ]);
  });

  it("is disabled without a key", async () => {
    expect(new BraveSearch({}).enabled).toBe(false);
    await expect(new BraveSearch({}).search("x")).rejects.toThrow(/not configured/);
  });

  it("surfaces HTTP errors", async () => {
    const search = new BraveSearch({
      apiKey: "k",
      fetchImpl: async () => new Response("nope", { status: 429 }),
    });
    await expect(search.search("x")).rejects.toThrow(/429/);
  });

  it("can drive domain search", async () => {
    const provider = asDomainSearchProvider({
      name: "brave",
      search: async () => [{ title: "t", url: "https://acme.com", snippet: "" }],
    });
    expect(await provider.search("acme")).toEqual(["https://acme.com"]);
  });
});
