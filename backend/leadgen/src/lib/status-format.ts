// Human-readable rendering of the /v1/status snapshot (used by the status CLI).

import type { StatusSnapshot } from "./status.js";

export function formatStatus(snapshot: StatusSnapshot): string {
  const lines: string[] = [];
  const section = (title: string, rows: string[]) => {
    lines.push(title, "-".repeat(title.length), ...(rows.length > 0 ? rows : ["(none)"]), "");
  };

  section(
    "Companies by status",
    snapshot.totalsByStatus.map((row) => `${row.status.padEnd(18)} ${row.count}`),
  );
  section(
    "Skip reasons",
    snapshot.skipReasons.map((row) => `${row.reason.padEnd(18)} ${row.count}`),
  );
  section(
    "Emails by tier",
    snapshot.emailsByTier.map((row) => `${row.tier.padEnd(18)} ${row.count}`),
  );
  section(
    "Recent runs",
    snapshot.recentRuns.map(
      (run) =>
        `${run.startedAt}  ${run.source.padEnd(16)} found=${run.itemsFound} new=${run.itemsNew}${
          run.error ? ` error=${run.error}` : ""
        }`,
    ),
  );
  section(
    "Recent events",
    snapshot.recentEvents.map(
      (event) =>
        `${event.ts}  ${event.level.padEnd(5)} ${event.kind}${
          event.companyId ? ` company=${event.companyId}` : ""
        }`,
    ),
  );

  return lines.join("\n").trimEnd();
}
