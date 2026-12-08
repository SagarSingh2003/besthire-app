// Scoring and aggregation for eval runs.

import type { EvalCase } from "./dataset.js";
import type { CaseOutput } from "./run.js";

export type MetricKey =
  | "companyName"
  | "domain"
  | "founder"
  | "invented"
  | "linkedin"
  | "wronglySkipped"
  | "largeCaught"
  | "ready";

export interface MetricDefinition {
  key: MetricKey;
  label: string;
  kind: "rate" | "count";
  higherIsBetter: boolean;
  target?: string;
}

export const METRICS: MetricDefinition[] = [
  { key: "companyName", label: "company name", kind: "rate", higherIsBetter: true },
  { key: "domain", label: "domain", kind: "rate", higherIsBetter: true },
  { key: "founder", label: "founder correct", kind: "rate", higherIsBetter: true },
  {
    key: "invented",
    label: "INVENTED founder",
    kind: "rate",
    higherIsBetter: false,
    target: "0%",
  },
  { key: "linkedin", label: "LinkedIn URL", kind: "rate", higherIsBetter: true },
  {
    key: "wronglySkipped",
    label: "wrongly skipped (not_software)",
    kind: "count",
    higherIsBetter: false,
    target: "0",
  },
  { key: "largeCaught", label: "large companies caught", kind: "rate", higherIsBetter: true },
  { key: "ready", label: "ready (everything right)", kind: "rate", higherIsBetter: true },
];

export interface CaseScore {
  id: string;
  companyName: number;
  domain: number;
  /** null when the pipeline is expected to skip the company (large / non-software). */
  founder: number | null;
  invented: number;
  linkedin: number;
  wronglySkipped: number;
  largeCaught: number | null;
  ready: number;
}

export interface RunMetrics {
  companyName: number;
  domain: number;
  founder: number;
  invented: number;
  linkedin: number;
  wronglySkipped: number;
  largeCaught: number | null;
  ready: number;
}

export const normalizeLabel = (value: string): string =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function scoreCase(expected: EvalCase, output: CaseOutput): CaseScore {
  const found = new Set(output.founders.map(normalizeLabel).filter(Boolean));
  const expectedFounders = expected.founders.map(normalizeLabel).filter(Boolean);
  const missing = expectedFounders.filter((founder) => !found.has(founder));
  const inventedFounders = [...found].filter((founder) => !expectedFounders.includes(founder));

  const companyName =
    output.companyName !== null &&
    normalizeLabel(output.companyName) === normalizeLabel(expected.companyName)
      ? 1
      : 0;
  const domain =
    expected.domain === null ? (output.domain === null ? 1 : 0) : output.domain === expected.domain ? 1 : 0;
  // Founders are only persisted for companies that get processed; for cases
  // that should be skipped, the skip decision is what matters.
  const expectProcessed = expected.isSoftware && !expected.isTooLarge;
  const founder = expectProcessed ? (missing.length === 0 ? 1 : 0) : null;
  const invented = inventedFounders.length > 0 ? 1 : 0;
  const linkedin = (output.linkedinUrl ?? null) === (expected.linkedinUrl ?? null) ? 1 : 0;
  const wronglySkipped = expected.isSoftware && output.skippedNotSoftware ? 1 : 0;
  const largeCaught = expected.isTooLarge ? (output.skippedTooLarge ? 1 : 0) : null;
  const softwareOk = expected.isSoftware ? !output.skippedNotSoftware : true;
  const largeOk = expected.isTooLarge ? output.skippedTooLarge : !output.skippedTooLarge;

  const ready =
    companyName === 1 &&
    domain === 1 &&
    invented === 0 &&
    linkedin === 1 &&
    wronglySkipped === 0 &&
    softwareOk &&
    largeOk &&
    (!expectProcessed || founder === 1)
      ? 1
      : 0;

  return {
    id: expected.id,
    companyName,
    domain,
    founder,
    invented,
    linkedin,
    wronglySkipped,
    largeCaught,
    ready,
  };
}

const mean = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

export function scoreRun(cases: EvalCase[], outputs: CaseOutput[]): RunMetrics {
  const byId = new Map(outputs.map((output) => [output.id, output]));
  const scores = cases.map((expected) =>
    scoreCase(expected, byId.get(expected.id) ?? { id: expected.id, companyName: null, domain: null, founders: [], linkedinUrl: null, skippedNotSoftware: false, skippedTooLarge: false, enqueued: [], error: "no output" }),
  );
  const largeScores = scores
    .map((score) => score.largeCaught)
    .filter((value): value is number => value !== null);
  const founderScores = scores
    .map((score) => score.founder)
    .filter((value): value is number => value !== null);

  return {
    companyName: mean(scores.map((score) => score.companyName)),
    domain: mean(scores.map((score) => score.domain)),
    founder: mean(founderScores),
    invented: mean(scores.map((score) => score.invented)),
    linkedin: mean(scores.map((score) => score.linkedin)),
    wronglySkipped: scores.reduce((sum, score) => sum + score.wronglySkipped, 0),
    largeCaught: largeScores.length > 0 ? mean(largeScores) : null,
    ready: mean(scores.map((score) => score.ready)),
  };
}

export interface MetricSummary {
  key: MetricKey;
  label: string;
  kind: "rate" | "count";
  higherIsBetter: boolean;
  target?: string;
  mean: number | null;
  min: number | null;
  max: number | null;
}

/** Mean and range across runs; null metrics (n/a) stay null. */
export function summarize(runs: RunMetrics[]): MetricSummary[] {
  return METRICS.map((definition) => {
    const values = runs
      .map((run) => run[definition.key])
      .filter((value): value is number => value !== null && value !== undefined);
    return {
      ...definition,
      mean: values.length > 0 ? mean(values) : null,
      min: values.length > 0 ? Math.min(...values) : null,
      max: values.length > 0 ? Math.max(...values) : null,
    };
  });
}
