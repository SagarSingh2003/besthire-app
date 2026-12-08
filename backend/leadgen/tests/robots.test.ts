import { describe, expect, it } from "vitest";
import { isPathAllowed, parseRobotsTxt, RobotsCache } from "../src/lib/http/robots.js";

const sample = `
# comment
User-agent: *
Disallow: /private
Allow: /private/public

User-agent: besthire
Disallow: /crawl
Crawl-delay: 2
`;

describe("parseRobotsTxt", () => {
  it("prefers the most specific user-agent group", () => {
    const rules = parseRobotsTxt(sample, "besthire");
    expect(isPathAllowed(rules, "/crawl")).toBe(false);
    // The * group does not apply when a specific group matched.
    expect(isPathAllowed(rules, "/private")).toBe(true);
    expect(rules.crawlDelayMs).toBe(2_000);
  });

  it("falls back to the * group", () => {
    const rules = parseRobotsTxt(sample, "otherbot");
    expect(isPathAllowed(rules, "/private/x")).toBe(false);
    expect(isPathAllowed(rules, "/private/public/x")).toBe(true);
    expect(isPathAllowed(rules, "/anything")).toBe(true);
  });

  it("supports * wildcards and $ anchors", () => {
    const rules = parseRobotsTxt(
      "User-agent: *\nDisallow: /*.pdf$\nDisallow: /tmp*/\n",
      "bot",
    );
    expect(isPathAllowed(rules, "/docs/file.pdf")).toBe(false);
    expect(isPathAllowed(rules, "/docs/file.pdf.html")).toBe(true);
    expect(isPathAllowed(rules, "/tmp123/page")).toBe(false);
  });

  it("treats an empty Disallow as allow-all", () => {
    expect(isPathAllowed(parseRobotsTxt("User-agent: *\nDisallow:", "bot"), "/anything")).toBe(true);
  });
});

describe("RobotsCache", () => {
  it("caches per origin and expires after the TTL", async () => {
    let now = 0;
    let fetches = 0;
    const cache = new RobotsCache({
      fetchText: async () => {
        fetches += 1;
        return { status: 200, text: "User-agent: *\nDisallow: /no" };
      },
      userAgentToken: "besthire",
      ttlMs: 1_000,
      now: () => now,
    });

    expect(await cache.isAllowed("https://a.com/no")).toBe(false);
    expect(await cache.isAllowed("https://a.com/no")).toBe(false);
    expect(fetches).toBe(1);

    now = 1_001;
    await cache.isAllowed("https://a.com/no");
    expect(fetches).toBe(2);

    // A different origin has its own entry.
    await cache.isAllowed("https://b.com/no");
    expect(fetches).toBe(3);
  });

  it("allows everything when robots.txt is missing or unreachable", async () => {
    const missing = new RobotsCache({
      fetchText: async () => ({ status: 404, text: "" }),
      userAgentToken: "besthire",
    });
    expect(await missing.isAllowed("https://a.com/anything")).toBe(true);

    const broken = new RobotsCache({
      fetchText: async () => {
        throw new Error("network down");
      },
      userAgentToken: "besthire",
    });
    expect(await broken.isAllowed("https://a.com/anything")).toBe(true);
  });
});
