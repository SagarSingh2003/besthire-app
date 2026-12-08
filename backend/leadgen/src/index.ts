import "dotenv/config";
import { buildApp } from "./api/app.js";
import { createDb } from "./db/client.js";
import { DrizzleCompanyReadStore, DrizzleSuppressionStore } from "./db/api-store.js";
import { DrizzleEmailGuessStore } from "./db/email-guess-store.js";
import { DrizzleCrawlLogStore } from "./db/crawl-log-store.js";
import { DrizzleDiscoverStore } from "./db/discover-store.js";
import { createMetricsCollector } from "./db/metrics-collector.js";
import { DrizzleStage6Store } from "./db/stage6-store.js";
import { AlertManager, HostRateLimitMonitor, SlackAlerter } from "./lib/alerts/alerts.js";
import { checkTcp } from "./lib/alerts/connectivity.js";
import { parseConfig } from "./lib/config.js";
import { createDiscoverRunner } from "./lib/discover/discover.js";
import { finalizeCompanyContact } from "./lib/email/company-contact.js";
import { VerificationQueue } from "./lib/email/queue.js";
import { EmailGuessService } from "./lib/email/email-guess-service.js";
import { ChainExtractor } from "./lib/extract/chain.js";
import { LlmExtractor } from "./lib/extract/llm.js";
import { HttpClient } from "./lib/http/http-client.js";
import { RobotsCache } from "./lib/http/robots.js";
import { HostRateLimiter } from "./lib/http/token-bucket.js";
import { TokenBucket } from "./lib/http/token-bucket.js";
import { createLogger } from "./lib/logger.js";
import { createLeadgenMetrics } from "./lib/metrics.js";
import { BullQueueAdmin } from "./lib/queues/admin.js";
import { closeQueues, createQueues } from "./lib/queues/queues.js";
import { createWorkers } from "./lib/queues/worker.js";
import { createSearchProvider } from "./lib/resolve/search-provider.js";
import { asDomainSearchProvider, BraveSearch } from "./lib/search/brave.js";
import { FirecrawlSearch, FirecrawlScraper } from "./lib/search/firecrawl.js";
import { FirecrawlPageReader } from "./lib/crawl/page-reader.js";
import { DuckDuckGoSearch } from "./lib/search/web-search.js";
import { DrizzleStatusProvider } from "./lib/status.js";
import { CompositeVerifier } from "./lib/verifiers/composite.js";
import { EmailableVerifier, isEmailableUrl } from "./lib/verifiers/emailable.js";
import { SmtpVerifier } from "./lib/verifiers/smtp.js";
import { ThirdPartyVerifier } from "./lib/verifiers/third-party.js";
import { htmlToText } from "./sources/html-text.js";
import { createRssSources } from "./sources/rss.js";
import { createWorkerConnection } from "./workers/index.js";
import { createProcessors } from "./workers/processors.js";
import { registerDiscoverScheduler } from "./workers/scheduler.js";

const config = parseConfig(process.env);
const logger = createLogger(config);
const { db, pool } = createDb(config.DATABASE_URL);
const metrics = createLeadgenMetrics();

// --- Alerts (Slack, deduped per host/kind) ----------------------------------
const slack = new SlackAlerter({
  webhookUrl: config.SLACK_WEBHOOK_URL,
  timeoutMs: config.HTTP_TIMEOUT_MS,
});
const alerts = new AlertManager({
  sender: slack,
  dedupeWindowMs: config.ALERT_DEDUPE_MINUTES * 60_000,
});
const rateLimitMonitor = new HostRateLimitMonitor({
  threshold: config.ALERT_CONSECUTIVE_429_THRESHOLD,
  onAlert: (info) => {
    void alerts.raise({
      kind: "rate_limited",
      host: info.host,
      attempts: info.consecutive,
      error: `HTTP ${info.status} x${info.consecutive}`,
    });
  },
});

// Best-effort: a blocked SMTP port 25 means SMTP verification cannot work.
void checkTcp("gmail-smtp-in.l.google.com", 25, 3_000).then((open) => {
  if (open) return undefined;
  return alerts.raise({
    kind: "smtp_port_blocked",
    host: "gmail-smtp-in.l.google.com",
    error: "TCP 25 unreachable",
  });
});

// --- Shared HTTP client (per-host buckets, robots, retries, crawl_log) -----
const userAgent = `besthire-leadgen/0.1 (+${config.CONTACT_EMAIL})`;
const crawlLog = new DrizzleCrawlLogStore(db);
const robots = config.ROBOTS_ENABLED
  ? new RobotsCache({
      userAgentToken: "besthire",
      ttlMs: config.ROBOTS_CACHE_TTL_MS,
      fetchText: async (url) => {
        const response = await fetch(url, {
          headers: { "user-agent": userAgent },
          signal: AbortSignal.timeout(config.HTTP_TIMEOUT_MS),
        });
        return { status: response.status, text: await response.text() };
      },
    })
  : undefined;
const http = new HttpClient({
  userAgent,
  timeoutMs: config.HTTP_TIMEOUT_MS,
  maxRedirects: config.HTTP_MAX_REDIRECTS,
  rateLimiter: new HostRateLimiter({
    capacity: config.HTTP_RATE_LIMIT_BURST,
    refillPerSecond: config.HTTP_RATE_LIMIT_PER_SECOND,
  }),
  robots,
  onAttempt: (attempt) => crawlLog.record(attempt),
  onRateLimited: (info) => {
    rateLimitMonitor.record(info.host, info.status);
    metrics.http429.inc({ host: info.host });
  },
  onHostSuccess: (host) => rateLimitMonitor.reset(host),
  backoff: {
    baseMs: config.RETRY_BASE_MS,
    capMs: config.RETRY_CAP_MS,
    maxAttempts: config.RETRY_MAX_ATTEMPTS,
  },
});

// --- LLM (optional) ---------------------------------------------------------
// Client-side limiter keeps free-tier per-minute quotas from being blown up.
const llmLimiter = new TokenBucket({
  capacity: 1,
  refillPerSecond: config.LLM_RATE_LIMIT_PER_MINUTE / 60,
});
const llm = new LlmExtractor({
  apiKey: config.LLM_API_KEY,
  model: config.LLM_MODEL,
  timeoutMs: config.LLM_TIMEOUT_MS,
  beforeCall: () => llmLimiter.take(),
  backoff: { baseMs: config.RETRY_BASE_MS, capMs: config.RETRY_CAP_MS },
  costPer1kInputUsd: config.LLM_COST_PER_1K_INPUT_USD,
  costPer1kOutputUsd: config.LLM_COST_PER_1K_OUTPUT_USD,
  onFailure: (info) => {
    void alerts.raise({ kind: "llm_failing", host: "llm", error: info.detail });
  },
  onUsage: (usage) => {
    metrics.llmTokens.inc({ direction: "input" }, usage.inputTokens);
    metrics.llmTokens.inc({ direction: "output" }, usage.outputTokens);
    metrics.llmCost.inc({}, usage.costUsd);
  },
});
const llmEnabled = config.LLM_EXTRACT_ENABLED && llm.enabled;

// --- Email finder (stage 3) --------------------------------------------------
const smtp = new SmtpVerifier({
  port: config.SMTP_PORT,
  timeoutMs: config.SMTP_TIMEOUT_MS,
  maxPerMx: config.SMTP_MAX_PER_MX,
  breakerThreshold: config.SMTP_BREAKER_THRESHOLD,
  breakerCooldownMs: config.SMTP_BREAKER_COOLDOWN_MS,
});
const thirdParty = isEmailableUrl(config.EMAIL_VERIFIER_URL)
  ? new EmailableVerifier({
      apiKey: config.EMAIL_VERIFIER_API_KEY,
      url: config.EMAIL_VERIFIER_URL,
      timeoutMs: config.HTTP_TIMEOUT_MS,
      cooldownMs: config.EMAIL_VERIFIER_COOLDOWN_MS,
    })
  : new ThirdPartyVerifier({
      apiKey: config.EMAIL_VERIFIER_API_KEY,
      url: config.EMAIL_VERIFIER_URL,
      timeoutMs: config.HTTP_TIMEOUT_MS,
    });
const verifier = config.SMTP_VERIFY_ENABLED
  ? new CompositeVerifier({ smtp, thirdParty })
  : thirdParty;

const stage6Store = new DrizzleStage6Store(db);
const suppressionStore = new DrizzleSuppressionStore(db);
const verificationQueue = new VerificationQueue(logger);
const emailGuess = new EmailGuessService({
  store: new DrizzleEmailGuessStore(db),
  verifier,
  queue: verificationQueue,
  cacheDays: config.EMAIL_CACHE_DAYS,
  maxCandidatesToVerify: config.EMAIL_VERIFY_MAX_CANDIDATES,
  onProbe: (info) => metrics.verificationLatency.observe({}, info.ms / 1000),
  // Stage 8 rule: enriched when a verified founder address exists at
  // site_founder/site_pattern, otherwise needs_contact.
  onVerified: async ({ domain }) => {
    await finalizeCompanyContact(stage6Store, domain);
  },
});

// --- Discover worker (stage 5) ---------------------------------------------
const fetchText = async (url: string): Promise<string | null> => {
  const result = await http.get(url);
  return result.status >= 200 && result.status < 300 ? result.body : null;
};
const fetchArticleText = async (url: string): Promise<string | null> => {
  const result = await http.get(url);
  if (result.status < 200 || result.status >= 300) return null;
  return htmlToText(result.body);
};

const extractor = new ChainExtractor({
  ...(llmEnabled ? { llm } : {}),
  onLlmFailure: (err) => {
    logger.warn({ err }, "LLM extraction failed, falling back to rules");
  },
});
const sources = createRssSources(
  config.RSS_FEEDS.split(",")
    .map((feed) => feed.trim())
    .filter(Boolean),
  fetchText,
);
const discover = createDiscoverRunner({
  sources,
  extractor,
  fetchArticleText,
  store: new DrizzleDiscoverStore(db),
  logger,
  minArticleChars: config.ARTICLE_MIN_TEXT_CHARS,
  maxItemsPerSource: config.DISCOVER_MAX_ITEMS_PER_SOURCE,
  ...(llmEnabled ? { pageClassifier: llm } : {}),
  onSourceStats: (stats) => {
    if (stats.error) {
      void alerts.raise({
        kind: "source_success_rate",
        host: stats.source,
        attempts: stats.itemsFound,
        error: stats.error,
      });
      return;
    }
    const rate = stats.itemsFound > 0 ? stats.itemsNew / stats.itemsFound : 0;
    if (stats.itemsFound >= 5 && rate < config.ALERT_SOURCE_SUCCESS_RATE) {
      void alerts.raise({
        kind: "source_success_rate",
        host: stats.source,
        attempts: stats.itemsFound,
        error: `success rate ${rate.toFixed(2)} < ${config.ALERT_SOURCE_SUCCESS_RATE}`,
      });
    }
  },
});

// --- Queues, workers, dead letters (stage 4) --------------------------------
const queueConnection = createWorkerConnection(config.REDIS_URL);
const queues = createQueues(queueConnection, { attempts: config.RETRY_MAX_ATTEMPTS });
const queueAdmin = new BullQueueAdmin(queues);
const statusProvider = new DrizzleStatusProvider(db);

// Firecrawl (official API) > Brave (official API) > DuckDuckGo HTML scrape.
const braveSearch = config.BRAVE_SEARCH_API_KEY
  ? new BraveSearch({ apiKey: config.BRAVE_SEARCH_API_KEY, timeoutMs: config.HTTP_TIMEOUT_MS })
  : null;
const firecrawlSearch = config.FIRECRAWL_API_KEY
  ? new FirecrawlSearch({ apiKey: config.FIRECRAWL_API_KEY, timeoutMs: config.HTTP_TIMEOUT_MS })
  : null;
const firecrawlScraper = config.FIRECRAWL_API_KEY
  ? new FirecrawlScraper({
      apiKey: config.FIRECRAWL_API_KEY,
      timeoutMs: config.HTTP_TIMEOUT_MS,
      cooldownMs: config.FIRECRAWL_COOLDOWN_MS,
      cacheTtlMs: config.FIRECRAWL_CACHE_TTL_MS,
    })
  : null;
const pageReader = firecrawlScraper ? new FirecrawlPageReader(firecrawlScraper) : null;
const searchProvider =
  createSearchProvider(config) ??
  (firecrawlSearch
    ? asDomainSearchProvider(firecrawlSearch)
    : braveSearch
      ? asDomainSearchProvider(braveSearch)
      : null);
const founderWebSearch = config.FOUNDER_SEARCH_ENABLED
  ? (firecrawlSearch ?? braveSearch ?? new DuckDuckGoSearch({ timeoutMs: config.HTTP_TIMEOUT_MS }))
  : null;

const processors = createProcessors({
  emailGuess,
  http,
  discover,
  enqueueResolveDomain: async (companyId) => {
    await queues["resolve-domain"].add("resolve-domain", { companyId });
  },
  stage6: {
    store: stage6Store,
    http,
    search: searchProvider,
    llm,
    suppression: suppressionStore,
    webSearch: founderWebSearch,
    pageReader,
    maxScrapes: config.FIRECRAWL_MAX_SCRAPES_PER_COMPANY,
    enqueueEnrich: async (payload) => {
      await queues["enrich-company"].add("enrich-company", payload);
    },
    enqueueGuessEmails: async (payload) => {
      await queues["guess-emails"].add("guess-emails", payload);
    },
  },
});
const workers = createWorkers({
  connection: queueConnection,
  processors,
  deadLetter: queues.deadLetter,
  concurrency: config.QUEUE_CONCURRENCY,
  backoff: { baseMs: config.RETRY_BASE_MS, capMs: config.RETRY_CAP_MS },
  onJobExhausted: (info) => {
    void alerts.raise({
      kind: "job_exhausted",
      host: info.queue,
      attempts: info.attemptsMade,
      error: info.failedReason,
    });
  },
  logger,
});

// Repeatable discover job every DISCOVER_INTERVAL_MS (idempotent upsert).
await registerDiscoverScheduler(queues.discover, { everyMs: config.DISCOVER_INTERVAL_MS });

// --- Public read API + metrics ---------------------------------------------
const metricsCollector = createMetricsCollector({ metrics, db, queues });

const app = buildApp({
  logger,
  apiKeys: config.EMAIL_API_KEYS.split(","),
  rateLimitPerMinute: config.EMAIL_API_RATE_LIMIT,
  emailGuess: { service: emailGuess },
  admin: { queueAdmin, statusProvider },
  publicApi: {
    companies: new DrizzleCompanyReadStore(db),
    suppressions: suppressionStore,
    metrics: metricsCollector,
  },
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "shutting down");
  await verificationQueue.idle();
  await Promise.all(workers.map((worker) => worker.close()));
  await closeQueues(queues);
  await queueConnection.quit();
  await app.close();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (error) {
  logger.error({ err: error }, "failed to start server");
  process.exit(1);
}
