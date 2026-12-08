// Queue names and the payloads/records that cross them.

export const QUEUE_NAMES = [
  "discover",
  "resolve-domain",
  "enrich-company",
  "guess-emails",
] as const;

export type QueueName = (typeof QUEUE_NAMES)[number];

export const DEAD_LETTER_QUEUE = "dead-letter";

export function isQueueName(value: string): value is QueueName {
  return (QUEUE_NAMES as readonly string[]).includes(value);
}

export interface GuessEmailsPayload {
  firstName: string;
  lastName: string;
  domain: string;
  force?: boolean;
}

export interface ResolveDomainPayload {
  companyId: string;
}

export interface EnrichCompanyPayload {
  companyId: string;
  includeLarge?: boolean;
  force?: boolean;
}

/** Stored on every dead-letter job: enough to replay it into its origin queue. */
export interface DeadLetterData {
  queue: QueueName;
  payload: unknown;
  originalJobId?: string;
  failedReason: string;
  attemptsMade: number;
  failedAt: string;
}
