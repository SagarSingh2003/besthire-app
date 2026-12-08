import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../evals/cli.js";
import { loadDataset, parseDataset, type EvalCase } from "../evals/lib/dataset.js";
import { evaluateDataset } from "../evals/lib/evaluate.js";
import { replayHttp } from "../evals/lib/replay.js";
import {
  formatTable,
  loadLatestRun,
  saveRun,
  type SavedRun,
} from "../evals/lib/report.js";
import { scoreCase, summarize, type RunMetrics } from "../evals/lib/score.js";
import { ChainExtractor } from "../src/lib/extract/chain.js";
import type { CaseOutput } from "../evals/lib/run.js";

const DATASET_PATH = fileURLToPath(
  new URL("../evals/fixtures/synthetic/dataset.json", import.meta.url),
);

const baseCase: EvalCase = {
  id: "case-1",
  articleUrl: "https://news.test/a",
  companyName: "Acme AI",
  domain: "acme.com",
  founders: ["Jane Doe"],
  linkedinUrl: "https://www.linkedin.com/company/acme",
  isSoftware: true,
  isTooLarge: false,
  pages: { "https://news.test/a": "<p>Acme AI raises $1M</p>" },
};

const output = (overrides: Partial<CaseOutput> = {}): CaseOutput => ({
  id: "case-1",
  companyName: "Acme AI",
  domain: "acme.com",
  founders: ["Jane Doe"],
  linkedinUrl: "https://www.linkedin.com/company/acme",
  skippedNotSoftware: false,
  skippedTooLarge: false,
  enqueued: [],
  ...overrides,
});

describe("dataset", () => {
  it("loads the committed synthetic fixture set", () => {
    const dataset = loadDataset(DATASET_PATH);
    expect(dataset.cases).toHaveLength(3);
    expect(dataset.cases.map((c) => c.id)).toEqual([
      "acme-software",
      "bright-agency",
      "mega-cloud",
    ]);
    for (const evalCase of dataset.cases) {
      expect(evalCase.pages[evalCase.articleUrl]).toBeTruthy();
    }
  });

  it("rejects malformed cases", () => {
    expect(() => parseDataset({ version: 1, cases: [] })).toThrow();
    expect(() =>
      parseDataset({ version: 1, cases: [{ id: "x", articleUrl: "not-a-url" }] }),
    ).toThrow();
  });
});

describe("recorded-page replay", () => {
  it("serves recorded pages and 404s everything else without network", async () => {
    const http = replayHttp({ "https://acme.com/": "<title>Acme</title>" });
    expect(await http.get("https://acme.com/")).toEqual({
      status: 200,
      body: "<title>Acme</title>",
    });
    expect(await http.get("https://elsewhere.com/")).toEqual({ status: 404, body: "" });
    expect(http.fetched).toEqual(["https://acme.com/", "https://elsewhere.com/"]);
  });
});

describe("scoreCase", () => {
  it("scores a perfect case as ready", () => {
    const score = scoreCase(baseCase, output());
    expect(score).toMatchObject({
      companyName: 1,
      domain: 1,
      founder: 1,
      invented: 0,
      linkedin: 1,
      wronglySkipped: 0,
      largeCaught: null,
      ready: 1,
    });
  });

  it("flags invented founders and is never ready with one", () => {
    const score = scoreCase(baseCase, output({ founders: ["Jane Doe", "Ghost Person"] }));
    expect(score.founder).toBe(1); // the expected one was found
    expect(score.invented).toBe(1);
    expect(score.ready).toBe(0);
  });

  it("flags missing founders, wrong domain and wrong LinkedIn", () => {
    const score = scoreCase(
      baseCase,
      output({ founders: [], domain: "other.com", linkedinUrl: null }),
    );
    expect(score.founder).toBe(0);
    expect(score.domain).toBe(0);
    expect(score.linkedin).toBe(0);
    expect(score.ready).toBe(0);
  });

  it("flags wrong not_software skips only when the company is software", () => {
    expect(scoreCase(baseCase, output({ skippedNotSoftware: true })).wronglySkipped).toBe(1);
    expect(
      scoreCase(
        { ...baseCase, isSoftware: false },
        output({ skippedNotSoftware: true, domain: "acme.com" }),
      ).wronglySkipped,
    ).toBe(0);
  });

  it("scores large companies caught", () => {
    const large = { ...baseCase, isTooLarge: true };
    expect(scoreCase(large, output({ skippedTooLarge: true })).largeCaught).toBe(1);
    expect(scoreCase(large, output()).largeCaught).toBe(0);
    expect(scoreCase(large, output()).ready).toBe(0);
  });

  it("does not penalize founder extraction for companies that should be skipped", () => {
    const large = { ...baseCase, isTooLarge: true };
    const score = scoreCase(large, output({ skippedTooLarge: true, founders: [] }));
    expect(score.founder).toBeNull();
    expect(score.ready).toBe(1);
  });

  it("treats a null domain label as 'no domain expected'", () => {
    expect(
      scoreCase({ ...baseCase, domain: null }, output({ domain: null })).domain,
    ).toBe(1);
    expect(scoreCase({ ...baseCase, domain: null }, output({ domain: "x.com" })).domain).toBe(0);
  });
});

describe("summarize", () => {
  it("reports mean and range across runs", () => {
    const run = (ready: number): RunMetrics => ({
      companyName: 1,
      domain: 1,
      founder: 1,
      invented: 0,
      linkedin: 1,
      wronglySkipped: 0,
      largeCaught: 1,
      ready,
    });
    const summary = summarize([run(1), run(0.5), run(0.5)]);
    const ready = summary.find((metric) => metric.key === "ready");
    expect(ready).toMatchObject({ mean: 2 / 3, min: 0.5, max: 1 });
  });

  it("keeps n/a metrics null", () => {
    const metrics: RunMetrics = {
      companyName: 1,
      domain: 1,
      founder: 1,
      invented: 0,
      linkedin: 1,
      wronglySkipped: 0,
      largeCaught: null,
      ready: 1,
    };
    expect(summarize([metrics]).find((m) => m.key === "largeCaught")?.mean).toBeNull();
  });
});

describe("report", () => {
  const metrics: RunMetrics = {
    companyName: 0.5,
    domain: 1,
    founder: 0.5,
    invented: 0.2,
    linkedin: 1,
    wronglySkipped: 1,
    largeCaught: 1,
    ready: 0.3,
  };

  it("prints a comparison table against the previous run", () => {
    const previous: SavedRun = {
      savedAt: "2026-12-01T00:00:00.000Z",
      model: "gemini-2.5-flash",
      runs: 5,
      dataset: "funding-30.json",
      metrics: summarize([{ ...metrics, companyName: 0.4, wronglySkipped: 1 }]),
    };
    const table = formatTable(summarize([metrics]), previous);
    expect(table).toContain("Comparison vs previous run");
    expect(table).toContain("company name");
    expect(table).toContain("+10.0%"); // 50% now vs 40% before
    expect(table).toContain("INVENTED founder");
    expect(table).toContain("ready (everything right)");
  });

  it("says so when there is no previous run", () => {
    expect(formatTable(summarize([metrics]))).toContain("No previous run saved yet");
  });

  it("saves latest.json and reloads it", () => {
    const dir = mkdtempSync(join(tmpdir(), "leadgen-eval-"));
    try {
      saveRun(dir, {
        model: "m1",
        runs: 5,
        dataset: "d.json",
        metrics: summarize([metrics]),
      });
      const loaded = loadLatestRun(dir);
      expect(loaded?.metrics.find((m) => m.key === "ready")?.mean).toBeCloseTo(0.3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("eval CLI args", () => {
  it("parses the documented invocation", () => {
    expect(parseArgs(["--runs", "5", "--model", "gemini-2.5-flash"])).toMatchObject({
      runs: 5,
      model: "gemini-2.5-flash",
      save: true,
    });
  });

  it("rejects bad runs and unknown flags", () => {
    expect(() => parseArgs(["--runs", "0"])).toThrow(/runs/);
    expect(() => parseArgs(["--runs", "abc"])).toThrow(/runs/);
    expect(() => parseArgs(["--wat"])).toThrow(/Unknown argument/);
  });
});

describe("evaluateDataset (offline, fake LLM)", () => {
  it("scores the synthetic fixtures perfectly with a deterministic fake LLM", async () => {
    const dataset = loadDataset(DATASET_PATH);
    const llm = {
      enabled: true,
      extractFounders: async ({ text }: { text: string }) => {
        const candidates = [
          ["Jane Doe", "Jane Doe is the co-founder and CEO"],
          ["Priya Nair", "Priya Nair is the co-founder and CEO"],
        ] as const;
        return {
          founders: candidates
            .filter(([name]) => text.includes(name))
            .map(([name, evidence_snippet]) => ({
              name,
              title: "Co-founder & CEO",
              evidence_snippet,
            })),
        };
      },
    };

    const runs = await evaluateDataset(dataset.cases, {
      runs: 2,
      deps: { extractor: new ChainExtractor(), llm },
    });

    expect(runs).toHaveLength(2);
    for (const run of runs) {
      expect(run).toMatchObject({
        companyName: 1,
        domain: 1,
        founder: 1,
        invented: 0,
        linkedin: 1,
        wronglySkipped: 0,
        largeCaught: 1,
        ready: 1,
      });
    }
  });
});
