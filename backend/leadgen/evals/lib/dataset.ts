// Eval dataset: hand-labeled funding cases.
//
// Real-world sets contain real founder names, so they are NEVER committed:
// keep them in evals/dataset/ (gitignored). The repo ships a tiny synthetic
// fixture set in evals/fixtures/synthetic/dataset.json instead.

import { readFileSync } from "node:fs";
import { z } from "zod";

export const evalCaseSchema = z.object({
  id: z.string().min(1),
  articleUrl: z.url(),
  companyName: z.string().min(1),
  /** null = the article names no company site. */
  domain: z.string().min(1).nullable(),
  /** Founders the company site names (empty when it names none). */
  founders: z.array(z.string().min(1)),
  linkedinUrl: z.url().nullable(),
  isSoftware: z.boolean(),
  isTooLarge: z.boolean(),
  /**
   * Recorded pages: URL -> HTML. The article URL must be present; anything not
   * listed here is a 404 (the replay never touches the network).
   */
  pages: z.record(z.string(), z.string()),
});

export const evalDatasetSchema = z.object({
  version: z.literal(1),
  cases: z.array(evalCaseSchema).min(1),
});

export type EvalCase = z.infer<typeof evalCaseSchema>;
export type EvalDataset = z.infer<typeof evalDatasetSchema>;

export function parseDataset(json: unknown): EvalDataset {
  return evalDatasetSchema.parse(json);
}

export function loadDataset(path: string): EvalDataset {
  return parseDataset(JSON.parse(readFileSync(path, "utf8")));
}
