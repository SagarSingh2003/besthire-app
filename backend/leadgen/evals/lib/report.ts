// Comparison table + saved-run persistence.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MetricSummary } from "./score.js";

export interface SavedRun {
  savedAt: string;
  model: string;
  runs: number;
  dataset: string;
  metrics: MetricSummary[];
}

const formatValue = (value: number, kind: "rate" | "count"): string =>
  kind === "rate" ? `${(value * 100).toFixed(1)}%` : value.toFixed(1);

function formatRange(summary: MetricSummary): string {
  if (summary.min === null || summary.max === null) return "n/a";
  return `${formatValue(summary.min, summary.kind)} – ${formatValue(summary.max, summary.kind)}`;
}

function formatDelta(summary: MetricSummary, previous: SavedRun | undefined): string {
  const before = previous?.metrics.find((metric) => metric.key === summary.key)?.mean;
  if (before === undefined || before === null || summary.mean === null) return "–";
  const delta = summary.mean - before;
  if (delta === 0) return "0";
  const sign = delta > 0 ? "+" : "";
  return `${sign}${formatValue(delta, summary.kind)}`;
}

/** Plain-text table: metric, current mean, range, previous mean, delta. */
export function formatTable(current: MetricSummary[], previous?: SavedRun | null): string {
  const header = [
    "metric".padEnd(30),
    "mean".padStart(9),
    "range".padStart(20),
    "previous".padStart(9),
    "delta".padStart(9),
  ].join(" | ");

  const rows = current.map((summary) => {
    const previousMean = previous?.metrics.find((metric) => metric.key === summary.key)?.mean;
    return [
      summary.label.padEnd(30),
      (summary.mean === null ? "n/a" : formatValue(summary.mean, summary.kind)).padStart(9),
      formatRange(summary).padStart(20),
      (previousMean === null || previousMean === undefined
        ? "–"
        : formatValue(previousMean, summary.kind)
      ).padStart(9),
      formatDelta(summary, previous ?? undefined).padStart(9),
    ].join(" | ");
  });

  const title = previous
    ? `Comparison vs previous run (${previous.savedAt}, model ${previous.model}, ${previous.runs} runs)`
    : "No previous run saved yet";
  return [title, "", header, "-".repeat(header.length), ...rows].join("\n");
}

export function latestRunPath(resultsDir: string): string {
  return join(resultsDir, "latest.json");
}

export function loadLatestRun(resultsDir: string): SavedRun | null {
  const path = latestRunPath(resultsDir);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as SavedRun;
  } catch {
    return null;
  }
}

/** Saves latest.json and an immutable timestamped copy. */
export function saveRun(resultsDir: string, run: Omit<SavedRun, "savedAt">): SavedRun {
  mkdirSync(resultsDir, { recursive: true });
  const saved: SavedRun = { savedAt: new Date().toISOString(), ...run };
  const json = JSON.stringify(saved, null, 2);
  writeFileSync(latestRunPath(resultsDir), json);
  writeFileSync(join(resultsDir, `run-${saved.savedAt.replace(/[:.]/g, "-")}.json`), json);
  return saved;
}
