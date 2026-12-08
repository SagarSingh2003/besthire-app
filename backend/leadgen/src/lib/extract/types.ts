import { z } from "zod";

export interface ExtractionInput {
  title: string;
  url: string;
  text: string;
}

export interface Extraction {
  isFundingNews: boolean;
  company: string | null;
  round: string | null;
  amount: string | null;
  mentionedFounders: string[];
  source: "rules" | "llm";
}

export interface Extractor {
  extract(input: ExtractionInput): Promise<Extraction>;
}

/** Exact contract for the optional LLM extractor (validated, never trusted). */
export const llmExtractionSchema = z.object({
  is_funding_news: z.boolean(),
  company: z.string().min(1).nullable(),
  round: z.string().nullable(),
  amount: z.string().nullable(),
  mentioned_founders: z.array(z.string()),
});

export type LlmExtraction = z.infer<typeof llmExtractionSchema>;

/**
 * Raised when the LLM cannot produce a valid extraction. The job is retried by
 * BullMQ (retryable failure) - it is never turned into a company skip.
 */
export class ExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExtractionError";
  }
}
