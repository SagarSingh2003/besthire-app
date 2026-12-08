/** One item from a funding-news source, before extraction. */
export interface FundingItem {
  source: string;
  title: string;
  url: string;
  publishedAt?: Date;
  /** Feed summary/description (may be HTML or plain text). */
  summary?: string;
}

/**
 * Pluggable news source. `fetchNew(since)` returns items published after
 * `since`; items without a date are always returned.
 */
export interface Source {
  readonly name: string;
  fetchNew(since: Date): Promise<FundingItem[]>;
}
