import { describe, expect, it } from "vitest";
import { HttpClient } from "../src/lib/http/http-client.js";
import type { CrawlAttempt, HttpClientOptions } from "../src/lib/http/http-client.js";
import { RobotsCache } from "../src/lib/http/robots.js";
import { HostRateLimiter } from "../src/lib/http/token-bucket.js";
import { createSeededRng, fullJitterDelay } from "../src/lib/http/backoff.js";

const response = (status: number, body = "", headers: Record<string, string> = {}) =>
  new Response(body, { status, headers });

function makeClient(fetchImpl: typeof fetch, options: Partial<HttpClientOptions> = {}) {
  const attempts: CrawlAttempt[] = [];
  const sleeps: number[] = [];
  const client = new HttpClient({
    userAgent: "test-agent",
    timeoutMs: 1_000,
    maxRedirects: 2,
    rateLimiter: new HostRateLimiter({ capacity: 100, refillPerSecond: 100 }),
    fetchImpl,
    onAttempt: (attempt) => {
      attempts.push(attempt);
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    backoff: { rng: createSeededRng(3), maxAttempts: 3, ...(options.backoff ?? {}) },
    ...options,
  });
  return { client, attempts, sleeps };
}

describe("HttpClient", () => {
  it("logs every attempt and honors Retry-After on 429", async () => {
    let calls = 0;
    const { client, attempts, sleeps } = makeClient(async () => {
      calls += 1;
      return calls === 1 ? response(429, "", { "retry-after": "7" }) : response(200, "ok");
    });

    const result = await client.get("https://example.com/page");
    expect(result.status).toBe(200);
    expect(result.body).toBe("ok");
    expect(result.attempts).toBe(2);
    expect(sleeps).toEqual([7_000]);
    expect(attempts.map((a) => a.statusCode)).toEqual([429, 200]);
    expect(attempts[0]).toMatchObject({ host: "example.com", attempt: 1 });
  });

  it("uses seeded full-jitter backoff on 503 without Retry-After", async () => {
    let calls = 0;
    const { client, sleeps } = makeClient(async () =>
      ++calls === 1 ? response(503) : response(200),
    );
    await client.get("https://example.com");
    expect(sleeps).toEqual([fullJitterDelay(1, { rng: createSeededRng(3) })]);
  });

  it("gives up after the configured attempts", async () => {
    const { client, attempts } = makeClient(async () => response(429));
    const result = await client.get("https://example.com");
    expect(result.status).toBe(429);
    expect(result.attempts).toBe(3);
    expect(attempts).toHaveLength(3);
  });

  it("follows redirects and stops at the limit", async () => {
    let calls = 0;
    const { client } = makeClient(async () => {
      calls += 1;
      return response(302, "", { location: "/next" });
    });
    const result = await client.get("https://example.com/start");
    expect(result.status).toBe(302);
    expect(result.error).toMatch(/too many redirects/);
    expect(calls).toBe(3); // initial + maxRedirects(2)
  });

  it("retries network errors and returns status 0 when exhausted", async () => {
    const { client } = makeClient(async () => {
      throw new Error("ECONNRESET");
    });
    const result = await client.get("https://example.com");
    expect(result.status).toBe(0);
    expect(result.error).toContain("ECONNRESET");
  });

  it("reports rate limits and host successes", async () => {
    const events: string[] = [];
    let calls = 0;
    const { client } = makeClient(
      async () => (++calls === 1 ? response(429) : response(200)),
      {
        onRateLimited: ({ host, status }) => events.push(`limit:${host}:${status}`),
        onHostSuccess: (host) => events.push(`ok:${host}`),
      },
    );
    await client.get("https://example.com");
    expect(events).toEqual(["limit:example.com:429", "ok:example.com"]);
  });

  it("checks robots.txt before fetching", async () => {
    let fetches = 0;
    const robots = new RobotsCache({
      fetchText: async () => ({ status: 200, text: "User-agent: *\nDisallow: /private" }),
      userAgentToken: "test-agent",
    });
    const { client, attempts } = makeClient(
      async () => {
        fetches += 1;
        return response(200);
      },
      { robots },
    );

    const blocked = await client.get("https://example.com/private/page");
    expect(blocked.status).toBe(0);
    expect(blocked.error).toMatch(/robots/);
    expect(attempts[0]?.error).toMatch(/robots/);
    expect(fetches).toBe(0);

    const allowed = await client.get("https://example.com/public/page");
    expect(allowed.status).toBe(200);
    expect(fetches).toBe(1);
  });

  it("uses a separate token bucket per host", async () => {
    let now = 0;
    const bucketSleeps: number[] = [];
    const limiter = new HostRateLimiter({
      capacity: 1,
      refillPerSecond: 1,
      now: () => now,
      sleep: async (ms) => {
        bucketSleeps.push(ms);
        now += ms;
      },
    });
    const hosts: string[] = [];
    const { client } = makeClient(
      async (input) => {
        hosts.push(new URL(String(input)).host);
        return response(200);
      },
      { rateLimiter: limiter },
    );

    await client.get("https://a.com/1");
    await client.get("https://a.com/2"); // waits one second on a.com's bucket
    await client.get("https://b.com/1"); // b.com is untouched

    expect(hosts).toEqual(["a.com", "a.com", "b.com"]);
    expect(bucketSleeps).toEqual([1_000]);
  });
});
