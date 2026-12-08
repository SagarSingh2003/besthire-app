import { describe, expect, it } from "vitest";
import type { FastifyRequest } from "fastify";
import { createApiKeyGuard } from "../src/lib/api-key.js";

const request = (key?: string) =>
  ({ headers: key ? { "x-api-key": key } : {} }) as unknown as FastifyRequest;

describe("createApiKeyGuard", () => {
  it("rejects a missing key", async () => {
    const guard = createApiKeyGuard({ apiKeys: ["key-1"], limitPerMinute: 10 });
    await expect(guard(request())).rejects.toMatchObject({ statusCode: 401 });
  });

  it("rejects an unknown key", async () => {
    const guard = createApiKeyGuard({ apiKeys: ["key-1"], limitPerMinute: 10 });
    await expect(guard(request("key-2"))).rejects.toMatchObject({ statusCode: 401 });
  });

  it("accepts a configured key", async () => {
    const guard = createApiKeyGuard({ apiKeys: ["key-1"], limitPerMinute: 10 });
    await expect(guard(request("key-1"))).resolves.toBeUndefined();
  });

  it("rate limits per key in a fixed window", async () => {
    let now = 1_000_000;
    const guard = createApiKeyGuard({
      apiKeys: ["key-1", "key-2"],
      limitPerMinute: 2,
      now: () => now,
    });
    await guard(request("key-1"));
    await guard(request("key-1"));
    await expect(guard(request("key-1"))).rejects.toMatchObject({ statusCode: 429 });
    // Another key has its own bucket.
    await guard(request("key-2"));
    // A new window resets the first key.
    now += 60_001;
    await guard(request("key-1"));
  });

  it("refuses to serve when no keys are configured", async () => {
    const guard = createApiKeyGuard({ apiKeys: [], limitPerMinute: 10 });
    await expect(guard(request("anything"))).rejects.toMatchObject({ statusCode: 503 });
  });
});
