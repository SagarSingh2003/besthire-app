// Multi-run orchestration: N runs over the dataset, each with a fresh store.

import type { EvalCase } from "./dataset.js";
import { failedOutput, runCase, type CaseOutput, type RunCaseDeps } from "./run.js";
import { scoreRun, type RunMetrics } from "./score.js";

export interface EvaluateOptions {
  runs: number;
  deps: RunCaseDeps;
  /** Called with the 1-based run number before each run. */
  onRun?: (run: number, total: number) => void;
  /** Per-case output sink (useful for debugging a bad run). */
  onCase?: (output: CaseOutput) => void;
}

export async function evaluateDataset(
  cases: EvalCase[],
  options: EvaluateOptions,
): Promise<RunMetrics[]> {
  const results: RunMetrics[] = [];
  for (let run = 1; run <= options.runs; run++) {
    options.onRun?.(run, options.runs);
    const outputs: CaseOutput[] = [];
    for (const evalCase of cases) {
      let output: CaseOutput;
      try {
        output = await runCase(evalCase, options.deps);
      } catch (err) {
        output = failedOutput(evalCase.id, err);
      }
      options.onCase?.(output);
      outputs.push(output);
    }
    results.push(scoreRun(cases, outputs));
  }
  return results;
}
