import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AlertManager,
  formatAlert,
  HostRateLimitMonitor,
  SlackAlerter,
} from "../src/lib/alerts/alerts.js";
import type { Alert } from "../src/lib/alerts/alerts.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("AlertManager dedupe", () => {
  it("sends at most one alert per host/kind per 15 minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T00:00:00Z"));
    const sent: Alert[] = [];
    const manager = new AlertManager({
      sender: {
        send: async (alert) => {
          sent.push(alert);
          return true;
        },
      },
    });

    expect(
      await manager.raise({ kind: "rate_limited", host: "a.com", error: "HTTP 429", attempts: 5 }),
    ).toBe(true);
    expect(await manager.raise({ kind: "rate_limited", host: "a.com", attempts: 6 })).toBe(false);
    // Different host: separate key.
    expect(await manager.raise({ kind: "rate_limited", host: "b.com" })).toBe(true);
    // Different kind on the same host: separate key.
    expect(await manager.raise({ kind: "job_exhausted", host: "a.com" })).toBe(true);

    vi.advanceTimersByTime(15 * 60 * 1000 - 1);
    expect(await manager.raise({ kind: "rate_limited", host: "a.com" })).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await manager.raise({ kind: "rate_limited", host: "a.com" })).toBe(true);
    expect(sent).toHaveLength(4);
  });

  it("collapses concurrent raises for the same key", async () => {
    const sent: Alert[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const manager = new AlertManager({
      sender: {
        send: async (alert) => {
          sent.push(alert);
          await gate;
          return true;
        },
      },
    });

    const first = manager.raise({ kind: "rate_limited", host: "a.com" });
    const second = manager.raise({ kind: "rate_limited", host: "a.com" });
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("does not mark an alert as sent when delivery fails", async () => {
    const manager = new AlertManager({ sender: { send: async () => false } });
    expect(await manager.raise({ kind: "rate_limited", host: "a.com" })).toBe(false);
    expect(await manager.raise({ kind: "rate_limited", host: "a.com" })).toBe(false);
  });
});

describe("formatAlert / SlackAlerter", () => {
  it("includes host, error and attempt count", () => {
    expect(
      formatAlert({
        kind: "job_exhausted",
        host: "guess-emails",
        error: "boom",
        attempts: 6,
      }),
    ).toBe("[job_exhausted] host=guess-emails attempts=6 error=boom");
  });

  it("posts to the Slack webhook when configured", async () => {
    let body = "";
    let url = "";
    const alerter = new SlackAlerter({
      webhookUrl: "https://hooks.slack.test/x",
      fetchImpl: async (input, init) => {
        url = String(input);
        body = String(init?.body);
        return new Response("ok", { status: 200 });
      },
    });
    expect(
      await alerter.send({
        kind: "smtp_port_blocked",
        host: "mx.example.com",
        error: "port 25 blocked",
        attempts: 3,
      }),
    ).toBe(true);
    expect(url).toBe("https://hooks.slack.test/x");
    const text = (JSON.parse(body) as { text: string }).text;
    expect(text).toContain("mx.example.com");
    expect(text).toContain("attempts=3");
    expect(text).toContain("port 25 blocked");
  });

  it("is a no-op without a webhook", async () => {
    expect(await new SlackAlerter({}).send({ kind: "rate_limited" })).toBe(false);
  });
});

describe("HostRateLimitMonitor", () => {
  it("alerts once when N consecutive limits are hit and resets on success", () => {
    const alerts: number[] = [];
    const monitor = new HostRateLimitMonitor({
      threshold: 3,
      onAlert: (info) => {
        alerts.push(info.consecutive);
      },
    });
    monitor.record("a.com", 429);
    monitor.record("a.com", 429);
    expect(alerts).toEqual([]);
    monitor.record("a.com", 429);
    expect(alerts).toEqual([3]);
    monitor.record("a.com", 429); // no duplicate at 4
    expect(alerts).toEqual([3]);

    monitor.reset("a.com");
    monitor.record("a.com", 429);
    monitor.record("a.com", 429);
    monitor.record("a.com", 429);
    expect(alerts).toEqual([3, 3]);
  });
});
