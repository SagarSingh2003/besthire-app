// Per-host token bucket: polite crawling without a global lock between hosts.

export interface TokenBucketOptions {
  /** Maximum tokens kept while idle (burst size). Default 1. */
  capacity?: number;
  /** Tokens added per second. Default 1. */
  refillPerSecond?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class TokenBucket {
  private readonly capacity: number;
  private readonly refillPerSecond: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private tokens: number;
  private lastRefill: number;

  constructor(options: TokenBucketOptions = {}) {
    this.capacity = options.capacity ?? 1;
    this.refillPerSecond = options.refillPerSecond ?? 1;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
    this.tokens = this.capacity;
    this.lastRefill = this.now();
  }

  private refill(): void {
    const current = this.now();
    const elapsedMs = current - this.lastRefill;
    if (elapsedMs <= 0) return;
    this.tokens = Math.min(
      this.capacity,
      this.tokens + (elapsedMs / 1000) * this.refillPerSecond,
    );
    this.lastRefill = current;
  }

  /** Non-blocking: takes tokens if available. */
  tryTake(count = 1): boolean {
    this.refill();
    if (this.tokens >= count) {
      this.tokens -= count;
      return true;
    }
    return false;
  }

  /** Blocks (via the injected sleep) until `count` tokens are available. */
  async take(count = 1): Promise<void> {
    for (;;) {
      if (this.tryTake(count)) return;
      this.refill();
      const missing = count - this.tokens;
      const waitMs = Math.max(1, Math.ceil((missing / this.refillPerSecond) * 1000));
      await this.sleep(waitMs);
    }
  }

  get available(): number {
    this.refill();
    return this.tokens;
  }
}

/** One bucket per host, so a slow host never throttles the others. */
export class HostRateLimiter {
  private readonly buckets = new Map<string, TokenBucket>();

  constructor(private readonly options: TokenBucketOptions = {}) {}

  bucketFor(host: string): TokenBucket {
    let bucket = this.buckets.get(host);
    if (!bucket) {
      bucket = new TokenBucket(this.options);
      this.buckets.set(host, bucket);
    }
    return bucket;
  }

  async take(host: string, count = 1): Promise<void> {
    await this.bucketFor(host).take(count);
  }
}
