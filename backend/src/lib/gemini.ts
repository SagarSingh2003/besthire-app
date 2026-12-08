import { env } from "../config";

export function geminiConfigured(): boolean {
  return Boolean(env.GEMINI_API_KEY);
}

export interface GeminiJsonOptions {
  system: string;
  prompt: string;
  schema?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  /** 0 disables thinking, so the whole output budget goes to the JSON answer. */
  thinkingBudget?: number;
}

type AttemptResult<T> = { kind: "ok"; value: T } | { kind: "not_found" } | { kind: "error" };

/**
 * One generateContent call. Failures are logged (status + short body, never the
 * key or URL) so a silently-disabled AI feature can be diagnosed from the logs.
 */
async function attempt<T>(
  model: string,
  opts: GeminiJsonOptions,
  allowRetry = true,
): Promise<AttemptResult<T>> {
  const controller = new AbortController();
  const startedAt = Date.now();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10_000);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY ?? "")}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.system }] },
        contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
        generationConfig: {
          temperature: opts.temperature ?? 0,
          responseMimeType: "application/json",
          ...(opts.schema ? { responseSchema: opts.schema } : {}),
          maxOutputTokens: opts.maxOutputTokens ?? 2048,
          ...(opts.thinkingBudget !== undefined
            ? { thinkingConfig: { thinkingBudget: opts.thinkingBudget } }
            : {}),
        },
      }),
    });

    const bodyText = await res.text();
    if (!res.ok) {
      // eslint-disable-next-line no-console
      console.warn(`[gemini] ${model} -> HTTP ${res.status}: ${bodyText.slice(0, 300)}`);
      // Some models (e.g. flash-lite) reject thinkingConfig with a 400 - retry once without it.
      if (res.status === 400 && opts.thinkingBudget !== undefined && allowRetry) {
        // eslint-disable-next-line no-console
        console.warn(`[gemini] ${model} rejected thinkingConfig, retrying without it`);
        const { thinkingBudget: _omit, ...rest } = opts;
        return attempt<T>(model, rest, false);
      }
      return res.status === 404 ? { kind: "not_found" } : { kind: "error" };
    }

    const json = JSON.parse(bodyText) as {
      candidates?: {
        content?: { parts?: { text?: string }[] };
        finishReason?: string;
      }[];
      usageMetadata?: Record<string, unknown>;
    };
    const candidate = json.candidates?.[0];
    const text =
      candidate?.content?.parts
        ?.map((p) => p.text)
        .filter(Boolean)
        .join("") ?? "";
    if (!text) {
      // eslint-disable-next-line no-console
      console.warn(
        `[gemini] ${model} returned no text (finishReason=${candidate?.finishReason ?? "unknown"}, possibly blocked or truncated)`,
      );
      return { kind: "error" };
    }
    try {
      return { kind: "ok", value: JSON.parse(text) as T };
    } catch {
      // eslint-disable-next-line no-console
      console.warn(
        `[gemini] ${model} returned non-JSON text (finishReason=${candidate?.finishReason ?? "unknown"}): ${text.slice(0, 200)}`,
      );
      return { kind: "error" };
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(
      `[gemini] ${model} request failed after ${Date.now() - startedAt}ms (timeout ${
        opts.timeoutMs ?? 10_000
      }ms, prompt ${opts.prompt.length} chars): ${err instanceof Error ? err.message : "unknown"}`,
    );
    return { kind: "error" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls Gemini with JSON output and returns the parsed object, or null on any
 * failure (not configured, timeout, rate limit, bad JSON). Callers must always
 * have a deterministic fallback. If the primary model is not available (404)
 * and GEMINI_MODEL_FALLBACK is set, the fallback model is tried once.
 */
export async function geminiJson<T>(opts: GeminiJsonOptions): Promise<T | null> {
  if (!geminiConfigured()) return null;

  const models = [env.GEMINI_MODEL];
  if (env.GEMINI_MODEL_FALLBACK && env.GEMINI_MODEL_FALLBACK !== env.GEMINI_MODEL) {
    models.push(env.GEMINI_MODEL_FALLBACK);
  }

  for (const model of models) {
    const result = await attempt<T>(model, opts);
    if (result.kind === "ok") return result.value;
    if (result.kind === "error") return null;
    // not_found -> try the next model, if any
  }
  return null;
}
