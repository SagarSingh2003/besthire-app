// Suppression list: addresses/domains that must never be contacted again.

export type SuppressionKind = "email" | "domain";

export interface SuppressionRecord {
  value: string;
  kind: SuppressionKind;
  reason: string;
  createdAt: Date;
}

export interface SuppressionStore {
  isSuppressed(value: string): Promise<boolean>;
  add(input: { value: string; kind: SuppressionKind; reason: string }): Promise<SuppressionRecord>;
  list(limit: number): Promise<SuppressionRecord[]>;
  remove(value: string): Promise<boolean>;
}
