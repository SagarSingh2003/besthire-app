// Wraps one pipeline step in a company_traces row (ok or error), so every
// step of resolve/enrich is observable.

import type { Stage6Store, TraceInput } from "./store.js";

export type TraceDetail = Record<string, unknown> | null;

export async function traced<T>(
  store: Pick<Stage6Store, "trace">,
  companyId: string,
  step: string,
  fn: () => Promise<T>,
  detail?: (result: T) => TraceDetail,
): Promise<T> {
  const startedAt = new Date();
  try {
    const result = await fn();
    const row: TraceInput = {
      companyId,
      step,
      startedAt,
      endedAt: new Date(),
      outcome: "ok",
      detail: detail ? detail(result) : null,
    };
    await store.trace(row);
    return result;
  } catch (err) {
    await store.trace({
      companyId,
      step,
      startedAt,
      endedAt: new Date(),
      outcome: "error",
      detail: { error: err instanceof Error ? err.message : String(err) },
    });
    throw err;
  }
}

/** Records a step that made a decision without doing work. */
export async function traceDecision(
  store: Pick<Stage6Store, "trace">,
  companyId: string,
  step: string,
  outcome: string,
  detail: TraceDetail = null,
): Promise<void> {
  const now = new Date();
  await store.trace({
    companyId,
    step,
    startedAt: now,
    endedAt: now,
    outcome,
    detail,
  });
}
