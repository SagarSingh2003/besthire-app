// In-memory SuppressionStore for API tests.

import type {
  SuppressionRecord,
  SuppressionStore,
} from "../../src/lib/api/suppressions.js";

export class MemorySuppressionStore implements SuppressionStore {
  readonly entries = new Map<string, SuppressionRecord>();

  async isSuppressed(value: string): Promise<boolean> {
    return this.entries.has(value.toLowerCase());
  }

  async add(input: {
    value: string;
    kind: "email" | "domain";
    reason: string;
  }): Promise<SuppressionRecord> {
    const record: SuppressionRecord = {
      value: input.value.toLowerCase(),
      kind: input.kind,
      reason: input.reason,
      createdAt: new Date(),
    };
    this.entries.set(record.value, record);
    return record;
  }

  async list(limit: number): Promise<SuppressionRecord[]> {
    return [...this.entries.values()].slice(0, limit);
  }

  async remove(value: string): Promise<boolean> {
    return this.entries.delete(value.toLowerCase());
  }
}
