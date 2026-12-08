#!/usr/bin/env node
// Eval CLI: replays recorded pages (no live network) while the LLM runs live.
//
//   pnpm eval --runs 5 --model <id>
//   npm run eval -- --runs 5 --model <id>

import "dotenv/config";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { ChainExtractor } from "../src/lib/extract/chain.js";
import { LlmExtractor } from "../src/lib/extract/llm.js";
import { loadDataset } from "./lib/dataset.js";
import { evaluateDataset } from "./lib/evaluate.js";
import { formatTable, loadLatestRun, saveRun } from "./lib/report.js";
import { summarize } from "./lib/score.js";

export interface EvalOptions {
  runs: number;
  model: string;
  dataset: string;
  resultsDir: string;
  save: boolean;
  help: boolean;
}

const resultsDirDefault = () => fileURLToPath(new URL("./results/", import.meta.url));

export function parseArgs(
  argv: string[],
  defaults: { model: string } = { model: "gemini-2.5-flash" },
): EvalOptions {
  const options: EvalOptions = {
    runs: 5,
    model: defaults.model,
    dataset: "",
    resultsDir: resultsDirDefault(),
    save: true,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--runs":
        options.runs = Number(argv[++i]);
        break;
      case "--model":
        options.model = argv[++i] ?? options.model;
        break;
      case "--dataset":
        options.dataset = argv[++i] ?? "";
        break;
      case "--results":
        options.resultsDir = argv[++i] ?? options.resultsDir;
        break;
      case "--no-save":
        options.save = false;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }

  if (!Number.isInteger(options.runs) || options.runs < 1) {
    throw new Error("--runs must be a positive integer");
  }
  return options;
}

/** The local hand-labeled set when present, else the committed synthetic set. */
export function defaultDatasetPath(): string {
  const local = fileURLToPath(new URL("./dataset/funding-30.json", import.meta.url));
  return existsSync(local) ? local : fileURLToPath(new URL("./fixtures/synthetic/dataset.json", import.meta.url));
}

function printUsage(): void {
  console.log(`Usage: eval [--runs N] [--model <id>] [--dataset <path>] [--results <dir>] [--no-save]

Replays recorded pages (no live network) and runs the LLM live.
LLM_API_KEY must be set in the environment.

Defaults:
  --runs     5
  --model    $LLM_MODEL or gemini-2.5-flash
  --dataset  evals/dataset/funding-30.json when present,
             else evals/fixtures/synthetic/dataset.json`);
}

async function main(): Promise<void> {
  let options: EvalOptions;
  try {
    options = parseArgs(process.argv.slice(2), {
      model: process.env.LLM_MODEL ?? "gemini-2.5-flash",
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    printUsage();
    process.exitCode = 1;
    return;
  }

  if (options.help) {
    printUsage();
    return;
  }

  const datasetPath = options.dataset || defaultDatasetPath();
  if (!existsSync(datasetPath)) {
    console.error(`Dataset not found: ${datasetPath}`);
    process.exitCode = 1;
    return;
  }

  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) {
    console.error("LLM_API_KEY is required: pages are replayed, but the LLM runs live.");
    process.exitCode = 1;
    return;
  }

  const llm = new LlmExtractor({
    apiKey,
    model: options.model,
    timeoutMs: Number(process.env.HTTP_TIMEOUT_MS ?? 15_000),
    backoff: {
      baseMs: Number(process.env.RETRY_BASE_MS ?? 2_000),
      capMs: Number(process.env.RETRY_CAP_MS ?? 300_000),
    },
  });
  const extractor = new ChainExtractor({ llm });
  const dataset = loadDataset(datasetPath);

  const runs = await evaluateDataset(dataset.cases, {
    runs: options.runs,
    deps: { extractor, llm },
    onRun: (run, total) => {
      console.error(`run ${run}/${total} (${dataset.cases.length} cases, model ${options.model})...`);
    },
    onCase: (output) => {
      // A failed case scores as 0; say so instead of hiding it in the mean.
      if (output.error) console.error(`  case ${output.id} failed: ${output.error}`);
      if (process.env.EVAL_DEBUG) {
        console.error(
          `  ${output.id}: founders=[${output.founders.join(", ")}] ` +
            `skipped=${output.skippedNotSoftware ? "not_software" : output.skippedTooLarge ? "too_large" : "-"}`,
        );
      }
    },
  });

  const summary = summarize(runs);
  const previous = loadLatestRun(options.resultsDir);
  console.log("");
  console.log(formatTable(summary, previous));
  console.log("");
  console.log(
    "Compare versions on the MEAN of at least 5 runs - single runs vary a lot (see evals/README.md).",
  );

  if (options.save) {
    const saved = saveRun(options.resultsDir, {
      model: options.model,
      runs: options.runs,
      dataset: basename(datasetPath),
      metrics: summary,
    });
    console.error(`saved run: ${saved.savedAt}`);
  }
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  void main();
}
