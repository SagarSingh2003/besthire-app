// Polite HTTP client: per-host token bucket, robots.txt check, timeout,
// redirect limit, and 429/503 retries (Retry-After or full-jitter backoff).
// Every attempt is reported through `onAttempt` so the caller can write it to
// crawl_log.

import {
  decideRetry,
  type BackoffOptions,
  DEFAULT_BACKOFF,
} from "./backoff.js";
import type { HostRateLimiter } from "./token-bucket.js";
import type { RobotsCache } from "./robots.js";

export interface CrawlAttempt {
  url: string;
  host: string;
  attempt: number;
  statusCode?: number;
  error?: string;
}

export interface HttpResult {
  url: string;
  status: number;
  body: string;
  headers: Record<string, string>;
  attempts: number;
  error?: string;
}

export interface HttpClientOptions {
  userAgent: string;
  timeoutMs: number;
  maxRedirects: number;
  rateLimiter: HostRateLimiter;
  robots?: RobotsCache;
  fetchImpl?: typeof fetch;
  onAttempt?: (attempt: CrawlAttempt) => void | Promise<void>;
  /** Called on every 429/503 so a monitor can spot consecutive rate limits. */
  onRateLimited?: (info: { host: string; status: number }) => void;
  /** Called when a host answers normally, resetting consecutive-limit counts. */
  onHostSuccess?: (host: string) => void;
  backoff?: BackoffOptions;
  sleep?: (ms: number) => Promise<void>;
}

interface InternalResult extends HttpResult {
  redirectTo?: string;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function headersToObject(headers: Headers): Record<string, string> {
  return Object.fromEntries(headers.entries());
}

export class HttpClient {
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly maxRedirects: number;
  private readonly rateLimiter: HostRateLimiter;
  private readonly robots?: RobotsCache;
  private readonly fetchImpl: typeof fetch;
  private readonly onAttempt?: HttpClientOptions["onAttempt"];
  private readonly onRateLimited?: HttpClientOptions["onRateLimited"];
  private readonly onHostSuccess?: HttpClientOptions["onHostSuccess"];
  private readonly backoff: BackoffOptions;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: HttpClientOptions) {
    this.userAgent = options.userAgent;
    this.timeoutMs = options.timeoutMs;
    this.maxRedirects = options.maxRedirects;
    this.rateLimiter = options.rateLimiter;
    this.robots = options.robots;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onAttempt = options.onAttempt;
    this.onRateLimited = options.onRateLimited;
    this.onHostSuccess = options.onHostSuccess;
    this.backoff = {
      maxAttempts: options.backoff?.maxAttempts ?? DEFAULT_BACKOFF.maxAttempts,
      baseMs: options.backoff?.baseMs,
      capMs: options.backoff?.capMs,
      rng: options.backoff?.rng,
    };
    this.sleep = options.sleep ?? defaultSleep;
  }

  /** GET with robots check, rate limiting, redirects and retries. */
  async get(
    input: string,
    options: { skipRobots?: boolean; headers?: Record<string, string> } = {},
  ): Promise<HttpResult> {
    let url = input;
    let redirects = 0;

    for (;;) {
      const result = await this.fetchWithRetries(url, options);
      if (result.redirectTo) {
        if (redirects >= this.maxRedirects) {
          return {
            url: result.url,
            status: result.status,
            body: result.body,
            headers: result.headers,
            attempts: result.attempts,
            error: result.error ?? "too many redirects",
          };
        }
        redirects += 1;
        url = result.redirectTo;
        continue;
      }
      return {
        url: result.url,
        status: result.status,
        body: result.body,
        headers: result.headers,
        attempts: result.attempts,
        ...(result.error ? { error: result.error } : {}),
      };
    }
  }

  private async fetchWithRetries(
    url: string,
    options: { skipRobots?: boolean; headers?: Record<string, string> },
  ): Promise<InternalResult> {
    const host = new URL(url).host;

    if (this.robots && !options.skipRobots) {
      const allowed = await this.robots.isAllowed(url);
      if (!allowed) {
        await this.onAttempt?.({ url, host, attempt: 1, error: "blocked by robots.txt" });
        return {
          url,
          status: 0,
          body: "",
          headers: {},
          attempts: 1,
          error: "blocked by robots.txt",
        };
      }
    }

    for (let attempt = 1; ; attempt++) {
      await this.rateLimiter.take(host);

      let response: Response | null = null;
      let error: string | undefined;
      try {
        response = await this.fetchImpl(url, {
          method: "GET",
          redirect: "manual",
          headers: { "user-agent": this.userAgent, ...options.headers },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }

      const status = response?.status ?? 0;
      const responseHeaders = response ? headersToObject(response.headers) : {};
      await this.onAttempt?.({
        url,
        host,
        attempt,
        ...(response ? { statusCode: status } : {}),
        ...(error ? { error } : {}),
      });

      if (response && status >= 300 && status < 400) {
        const location = response.headers.get("location");
        return {
          url,
          status,
          body: "",
          headers: responseHeaders,
          attempts: attempt,
          ...(location ? { redirectTo: new URL(location, url).toString() } : {}),
        };
      }

      if (status === 429 || status === 503) this.onRateLimited?.({ host, status });
      else if (status > 0 && status < 400) this.onHostSuccess?.(host);

      const decision = decideRetry(
        {
          status,
          retryAfter: response?.headers.get("retry-after") ?? null,
          attempt,
        },
        this.backoff,
      );
      if (decision.retry) {
        await this.sleep(decision.delayMs);
        continue;
      }

      return {
        url,
        status,
        body: response ? await response.text() : "",
        headers: responseHeaders,
        attempts: attempt,
        ...(error ? { error } : {}),
      };
    }
  }
}
