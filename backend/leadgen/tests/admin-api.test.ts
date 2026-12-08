import pino from "pino";
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/api/app.js";
import type { DeadLetterEntry, QueueAdmin } from "../src/lib/queues/admin.js";
import type { StatusProvider, StatusSnapshot } from "../src/lib/status.js";

const HEADERS = { "x-api-key": "test-key" };

const snapshot: StatusSnapshot = {
  totalsByStatus: [{ status: "enriched", count: 2 }],
  skipReasons: [{ reason: "not_software", count: 1 }],
  emailsByTier: [{ tier: "site_founder", count: 1 }],
  recentRuns: [],
  recentEvents: [],
};

function setup() {
  const calls: string[] = [];
  const dlq: DeadLetterEntry[] = [
    {
      id: "job-1",
      queue: "guess-emails",
      payload: { firstName: "Jane", lastName: "Doe", domain: "acme.com" },
      failedReason: "boom",
      attemptsMade: 6,
      failedAt: "2026-12-07T00:00:00Z",
    },
  ];
  const queueAdmin: QueueAdmin = {
    listDeadLetters: async (limit = 50) => {
      calls.push(`list:${limit}`);
      return dlq.slice(0, limit);
    },
    replay: async (id) => {
      calls.push(`replay:${id}`);
      return { queue: "guess-emails", newJobId: "new-1" };
    },
    pause: async (queue) => {
      calls.push(`pause:${queue}`);
    },
    resume: async (queue) => {
      calls.push(`resume:${queue}`);
    },
  };
  const statusProvider: StatusProvider = { snapshot: async () => snapshot };
  const app = buildApp({
    logger: pino({ level: "silent" }),
    apiKeys: ["test-key"],
    rateLimitPerMinute: 100,
    admin: { queueAdmin, statusProvider },
  });
  return { app, calls };
}

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

describe("admin API", () => {
  it("requires an API key", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({ method: "GET", url: "/v1/status" });
    expect(response.statusCode).toBe(401);
  });

  it("returns the status snapshot", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({ method: "GET", url: "/v1/status", headers: HEADERS });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(snapshot);
  });

  it("lists dead-letter jobs with a limit", async () => {
    const { app, calls } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "GET",
      url: "/v1/admin/dlq?limit=10",
      headers: HEADERS,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().jobs).toHaveLength(1);
    expect(response.json().jobs[0]).toMatchObject({ id: "job-1", queue: "guess-emails" });
    expect(calls).toContain("list:10");
  });

  it("rejects an invalid limit", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "GET",
      url: "/v1/admin/dlq?limit=0",
      headers: HEADERS,
    });
    expect(response.statusCode).toBe(400);
  });

  it("replays a dead-letter job", async () => {
    const { app, calls } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "POST",
      url: "/v1/admin/dlq/job-1/replay",
      headers: HEADERS,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ queue: "guess-emails", newJobId: "new-1" });
    expect(calls).toContain("replay:job-1");
  });

  it("pauses and resumes a queue", async () => {
    const { app, calls } = setup();
    apps.push(app);
    const pause = await app.inject({
      method: "POST",
      url: "/v1/admin/queues/guess-emails/pause",
      headers: HEADERS,
    });
    expect(pause.json()).toEqual({ ok: true, queue: "guess-emails", paused: true });
    const resume = await app.inject({
      method: "POST",
      url: "/v1/admin/queues/guess-emails/resume",
      headers: HEADERS,
    });
    expect(resume.json()).toEqual({ ok: true, queue: "guess-emails", paused: false });
    expect(calls).toEqual(["pause:guess-emails", "resume:guess-emails"]);
  });

  it("rejects an unknown queue name", async () => {
    const { app } = setup();
    apps.push(app);
    const response = await app.inject({
      method: "POST",
      url: "/v1/admin/queues/nope/pause",
      headers: HEADERS,
    });
    expect(response.statusCode).toBe(400);
  });
});
