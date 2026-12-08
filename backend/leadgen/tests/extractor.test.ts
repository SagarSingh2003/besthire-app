import { describe, expect, it } from "vitest";
import { ChainExtractor } from "../src/lib/extract/chain.js";
import { LlmExtractor, parseLlmJson } from "../src/lib/extract/llm.js";
import {
  extractCompanyFromTitle,
  extractFounderMentions,
  ruleExtract,
} from "../src/lib/extract/rule-based.js";
import {
  ExtractionError,
  llmExtractionSchema,
  type Extraction,
  type ExtractionInput,
} from "../src/lib/extract/types.js";

const input = (title: string, text = ""): ExtractionInput => ({
  title,
  url: "https://news.test/x",
  text,
});

const geminiResponse = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

function llm(
  fetchImpl: typeof fetch,
  options: Partial<ConstructorParameters<typeof LlmExtractor>[0]> = {},
) {
  return new LlmExtractor({
    apiKey: "key",
    model: "gemini-test",
    fetchImpl,
    sleep: async () => {},
    backoff: { rng: () => 0.5 },
    ...options,
  });
}

const validLlmJson = JSON.stringify({
  is_funding_news: false,
  company: null,
  round: null,
  amount: null,
  mentioned_founders: [],
});

describe("rule-based extraction", () => {
  it("extracts a US funding headline", () => {
    const result = ruleExtract(
      input("Acme AI raises $12M Series A to automate compliance", "Acme AI raised $12 million."),
    );
    expect(result).toMatchObject({
      company: "Acme AI",
      isFundingNews: true,
      round: "series a",
      source: "rules",
    });
    expect(result.amount).toBe("$12M");
  });

  it("extracts Indian amount formats and strips city prefixes", () => {
    const result = ruleExtract(input("Bengaluru-based Finly raises Rs 40 crore in Series B"));
    expect(result.company).toBe("Finly");
    expect(result.amount).toBe("Rs 40 crore");
    expect(result.round).toBe("series b");
  });

  it("does not treat a non-funding headline as funding news", () => {
    const result = ruleExtract(input("The best developer tools we tried this year"));
    expect(result.isFundingNews).toBe(false);
    expect(result.company).toBeNull();
  });

  it("pulls founder mentions from the text", () => {
    expect(extractFounderMentions("Founders Jane Doe and John Roe said")).toEqual([
      "Jane Doe",
      "John Roe",
    ]);
    expect(extractFounderMentions("No names here")).toEqual([]);
  });

  it("keeps multi-word company names", () => {
    expect(extractCompanyFromTitle("Exclusive: Nimbus Cloud closes $30M Series C")).toBe(
      "Nimbus Cloud",
    );
  });
});

describe("LlmExtractor", () => {
  it("maps valid JSON through the zod schema", async () => {
    const extractor = llm(async () =>
      geminiResponse(
        JSON.stringify({
          is_funding_news: true,
          company: "Acme",
          round: "seed",
          amount: "$5M",
          mentioned_founders: ["Jane Doe"],
        }),
      ),
    );
    const result = await extractor.extract(input("Acme raises $5M"));
    expect(result).toMatchObject({
      isFundingNews: true,
      company: "Acme",
      round: "seed",
      amount: "$5M",
      mentionedFounders: ["Jane Doe"],
      source: "llm",
    });
  });

  it("retries once on invalid output, then succeeds", async () => {
    let calls = 0;
    const extractor = llm(async () => {
      calls += 1;
      return geminiResponse(calls === 1 ? JSON.stringify({ is_funding_news: true }) : validLlmJson);
    });
    const result = await extractor.extract(input("x"));
    expect(calls).toBe(2);
    expect(result.isFundingNews).toBe(false);
  });

  it("fails the job after a second invalid output (retryable, not a skip)", async () => {
    let calls = 0;
    const extractor = llm(async () => {
      calls += 1;
      return geminiResponse("not json");
    });
    await expect(extractor.extract(input("x"))).rejects.toBeInstanceOf(ExtractionError);
    expect(calls).toBe(2);
  });

  it("retries busy/503 responses with backoff", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const extractor = llm(
      async () =>
        ++calls === 1 ? new Response("busy", { status: 503 }) : geminiResponse(validLlmJson),
      { sleep: async (ms) => void sleeps.push(ms) },
    );
    await extractor.extract(input("x"));
    expect(calls).toBe(2);
    expect(sleeps).toHaveLength(1);
  });

  it("honors Retry-After on 429", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const extractor = llm(
      async () =>
        ++calls === 1
          ? new Response("limited", { status: 429, headers: { "retry-after": "5" } })
          : geminiResponse(validLlmJson),
      { sleep: async (ms) => void sleeps.push(ms) },
    );
    await extractor.extract(input("x"));
    expect(sleeps).toEqual([5_000]);
  });

  it("reports LLM failures through onFailure", async () => {
    const failures: string[] = [];
    const extractor = llm(async () => geminiResponse("not json"), {
      onFailure: (info) => failures.push(info.kind),
    });
    await expect(extractor.extract(input("x"))).rejects.toThrow();
    expect(failures).toEqual(["invalid"]);
  });

  it("tolerates fenced JSON", () => {
    expect(parseLlmJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseLlmJson("nope")).toBeNull();
  });

  it("awaits beforeCall before each provider call", async () => {
    const order: string[] = [];
    const extractor = llm(
      async () => {
        order.push("fetch");
        return geminiResponse(validLlmJson);
      },
      {
        beforeCall: async () => {
          order.push("limit");
        },
      },
    );
    await extractor.extract(input("x"));
    expect(order).toEqual(["limit", "fetch"]);
  });

  it("validates the exact LLM contract", () => {
    expect(llmExtractionSchema.safeParse(JSON.parse(validLlmJson)).success).toBe(true);
    expect(llmExtractionSchema.safeParse({ is_funding_news: "yes" }).success).toBe(false);
    expect(
      llmExtractionSchema.safeParse({
        is_funding_news: true,
        company: "Acme",
        round: null,
        amount: null,
        mentioned_founders: "Jane",
      }).success,
    ).toBe(false);
  });
});

describe("ChainExtractor", () => {
  const llmStub = (result: Extraction, onCall: () => void) => ({
    enabled: true,
    extract: async () => {
      onCall();
      return result;
    },
  });

  it("prefers the LLM when it is enabled", async () => {
    let called = false;
    const chain = new ChainExtractor({
      llm: llmStub(
        { isFundingNews: true, company: "LLM Co", round: null, amount: null, mentionedFounders: [], source: "llm" },
        () => {
          called = true;
        },
      ),
    });
    const result = await chain.extract(input("Acme AI raises $12M Series A"));
    expect(called).toBe(true);
    expect(result).toMatchObject({ company: "LLM Co", source: "llm" });
  });

  it("falls back to rules when the LLM fails", async () => {
    const failures: unknown[] = [];
    const chain = new ChainExtractor({
      llm: {
        enabled: true,
        extract: async () => {
          throw new Error("LLM quota");
        },
      },
      onLlmFailure: (err) => {
        failures.push(err);
      },
    });
    const result = await chain.extract(input("Acme AI raises $12M Series A"));
    expect(result).toMatchObject({ company: "Acme AI", source: "rules" });
    expect(failures).toHaveLength(1);
  });

  it("rejects a company name that is really a headline", async () => {
    const chain = new ChainExtractor({
      llm: llmStub(
        { isFundingNews: true, company: "11 Companies", round: null, amount: null, mentionedFounders: [], source: "llm" },
        () => undefined,
      ),
    });
    const result = await chain.extract(input("11 companies raised money this week"));
    expect(result.company).toBeNull();
  });

  it("uses rules alone when the LLM is disabled", async () => {
    const chain = new ChainExtractor();
    const result = await chain.extract(input("An interesting round happened somewhere"));
    expect(result.source).toBe("rules");
  });

  it("skips the LLM when the text has no funding wording", async () => {
    let called = false;
    const chain = new ChainExtractor({
      llm: {
        enabled: true,
        extract: async () => {
          called = true;
          return { isFundingNews: false, company: null, round: null, amount: null, mentionedFounders: [], source: "llm" };
        },
      },
    });
    await chain.extract(input("How to pick a good laptop"));
    expect(called).toBe(false);
  });
});
