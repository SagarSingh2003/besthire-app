import { describe, expect, it } from "vitest";
import { formatStatus } from "../src/lib/status-format.js";
import type { StatusSnapshot } from "../src/lib/status.js";

const snapshot: StatusSnapshot = {
  totalsByStatus: [
    { status: "enriched", count: 2 },
    { status: "needs_contact", count: 1 },
  ],
  skipReasons: [{ reason: "too_large", count: 1 }],
  emailsByTier: [{ tier: "site_pattern", count: 3 }],
  recentRuns: [
    {
      id: "r1",
      source: "techcrunch.com",
      startedAt: "2026-12-07T00:00:00.000Z",
      finishedAt: "2026-12-07T00:01:00.000Z",
      itemsFound: 4,
      itemsNew: 2,
      error: null,
    },
    {
      id: "r2",
      source: "entrackr.com",
      startedAt: "2026-12-07T00:00:00.000Z",
      finishedAt: "2026-12-07T00:01:00.000Z",
      itemsFound: 0,
      itemsNew: 0,
      error: "timeout",
    },
  ],
  recentEvents: [
    {
      id: "e1",
      ts: "2026-12-07T00:02:00.000Z",
      level: "warn",
      kind: "skip",
      companyId: null,
      detail: { company: "Acme" },
    },
  ],
};

describe("formatStatus", () => {
  it("renders every section of the /v1/status snapshot", () => {
    const text = formatStatus(snapshot);
    for (const section of [
      "Companies by status",
      "Skip reasons",
      "Emails by tier",
      "Recent runs",
      "Recent events",
    ]) {
      expect(text).toContain(section);
    }
    expect(text).toContain("enriched");
    expect(text).toContain("too_large");
    expect(text).toContain("site_pattern");
    expect(text).toContain("techcrunch.com");
    expect(text).toContain("error=timeout");
    expect(text).toContain("warn");
  });

  it("prints (none) for empty sections", () => {
    const empty: StatusSnapshot = {
      totalsByStatus: [],
      skipReasons: [],
      emailsByTier: [],
      recentRuns: [],
      recentEvents: [],
    };
    expect(formatStatus(empty).match(/\(none\)/g)).toHaveLength(5);
  });
});
