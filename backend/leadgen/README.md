# leadgen

Lead generation service for the BestHire "anti job board": funding news in,
ranked founder contact out. Pipeline:

1. **discover** - pull funding articles from RSS sources, extract the company,
   skip non-funding/wrong pages, upsert companies.
2. **resolve-domain** - find and verify the company's real domain from the
   article links or a search provider.
3. **enrich-company** - crawl the site (team/leadership first), extract
   LinkedIn, founders, patterns and emails, apply company-level filters.
4. **guess-emails** - rank candidate founder addresses, verify them over SMTP
   (or a third-party verifier), and settle the company as `enriched` or
   `needs_contact`.

## Architecture

```mermaid
flowchart LR
  subgraph Sources
    RSS[RSS feeds<br/>TechCrunch, Entrackr, Inc42, Crunchbase]
  end

  RSS --> DQ[[discover]]
  DQ --> RQ[[resolve-domain]]
  RQ --> EQ[[enrich-company]]
  EQ --> GQ[[guess-emails]]

  DQ --> DB[(Postgres<br/>leadgen schema)]
  RQ --> DB
  EQ --> DB
  GQ --> DB

  DQ <--> RD[(Redis / BullMQ)]
  RQ <--> RD
  EQ <--> RD
  GQ <--> RD

  EQ --> HTTP[HTTP client<br/>per-host buckets, robots, retries]
  HTTP --> WEB[Company sites + articles]

  GQ --> SMTP[SMTP verifier<br/>RCPT TO only, never DATA]
  GQ --> TP[Third-party verifier<br/>optional fallback]
  SMTP --> MX[MX servers]
  TP --> VENDOR[Verifier API]

  DB --> API[Fastify API<br/>/v1/companies, /v1/email-guess,<br/>/v1/admin, /v1/status, /metrics]
  RD --> API
  API --> CLIENT[Dashboard / CLI]

  FAIL[[failed jobs]] --> DLQ[(dead-letter queue)]
  DLQ -. replay .-> DQ
  DLQ -. replay .-> RQ
  DLQ -. replay .-> EQ
  DLQ -. replay .-> GQ
```

Every worker writes `company_traces` rows; HTTP attempts go to `crawl_log`;
skips go to `events`; source runs go to `scrape_runs`.

## Stack

Node 22 + TypeScript, Fastify 5, Drizzle + PostgreSQL, BullMQ + Redis,
zod. Dependencies and the LLM model id are pinned exactly.

## Run it

```bash
cp .env.example .env
docker compose up -d          # Postgres on 5434 (or reuse the shared one on 5433) + Redis
npm ci
npm run db:migrate
npm run dev                   # http://localhost:4100
```

Useful commands:

| Command | What it does |
|---|---|
| `npm test` | unit + fixture end-to-end tests (no network/DB needed) |
| `npm run typecheck` / `npm run lint` / `npm run build` | static checks |
| `npm run status` | prints the `/v1/status` snapshot from the DB |
| `npm run discover:once` | enqueues one discover job |
| `npm run eval -- --runs 5 --model gemini-3.5-flash-lite` | eval harness (see `evals/README.md`) |
| `npm run db:studio` | browse the database |

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `development` \| `test` \| `production` |
| `PORT` / `HOST` | `4100` / `0.0.0.0` | HTTP listener |
| `LOG_LEVEL` | `info` | pino level |
| `DATABASE_URL` | - (required) | shared Postgres; only the `leadgen` schema is used |
| `REDIS_URL` | `redis://localhost:6379` | BullMQ connection |
| `CONTACT_EMAIL` | - (required) | honest User-Agent contact |
| `LLM_PROVIDER` | `gemini` | LLM vendor |
| `LLM_MODEL` | `gemini-3.5-flash-lite` | exact model id (a `-latest` alias is rejected) |
| `LLM_API_KEY` | empty | enables the optional LLM extractor |
| `LLM_EXTRACT_ENABLED` | `false` | use the LLM first for funding extraction (rules stay as the fallback) |
| `LLM_TIMEOUT_MS` | `60000` | LLM call timeout (separate from HTTP) |
| `LLM_RATE_LIMIT_PER_MINUTE` | `6` | client-side LLM request cap |
| `LLM_COST_PER_1K_INPUT_USD` / `..._OUTPUT_...` | `0` | pricing for the cost metric |
| `DOMAIN_SEARCH_PROVIDER` | `none` | `none` \| `google-cse` |
| `GOOGLE_CSE_API_KEY` / `GOOGLE_CSE_CX` | empty | required for `google-cse` |
| `SMTP_VERIFY_ENABLED` | `true` | enable the SMTP verifier |
| `SMTP_PORT` | `25` | SMTP port (relay port when 25 is blocked) |
| `SMTP_TIMEOUT_MS` | `10000` | socket timeout |
| `SMTP_MAX_PER_MX` | `2` | concurrent sessions per MX host |
| `SMTP_BREAKER_THRESHOLD` / `..._COOLDOWN_MS` | `3` / `60000` | circuit breaker |
| `EMAIL_API_KEYS` | empty | comma-separated API keys (all `/v1` endpoints) |
| `EMAIL_API_RATE_LIMIT` | `60` | requests per key per minute |
| `EMAIL_CACHE_DAYS` | `30` | email-guess cache window |
| `EMAIL_VERIFY_MAX_CANDIDATES` | `5` | probes per guess request |
| `EMAIL_VERIFIER_URL` / `EMAIL_VERIFIER_API_KEY` | empty | optional third-party verifier (both or neither) |
| `HTTP_RATE_LIMIT_PER_SECOND` / `HTTP_RATE_LIMIT_BURST` | `1` / `1` | per-host token bucket |
| `HTTP_TIMEOUT_MS` / `HTTP_MAX_REDIRECTS` | `15000` / `5` | outbound HTTP limits |
| `ROBOTS_ENABLED` / `ROBOTS_CACHE_TTL_MS` | `true` / `3600000` | robots.txt handling |
| `RETRY_BASE_MS` / `RETRY_CAP_MS` / `RETRY_MAX_ATTEMPTS` | `2000` / `300000` / `6` | full-jitter retry policy |
| `QUEUE_CONCURRENCY` | `2` | BullMQ worker concurrency |
| `SLACK_WEBHOOK_URL` | empty | alert webhook (disabled when empty) |
| `ALERT_DEDUPE_MINUTES` | `15` | one alert per host/kind per window |
| `ALERT_CONSECUTIVE_429_THRESHOLD` | `5` | consecutive 429s before alerting |
| `ALERT_SOURCE_SUCCESS_RATE` | `0.5` | source-health alert threshold |
| `RSS_FEEDS` | 4 feeds | comma-separated feed URLs (each becomes a source) |
| `DISCOVER_INTERVAL_MS` | `1800000` | repeatable discover job (30 min) |
| `ARTICLE_MIN_TEXT_CHARS` | `280` | below this, fetch the article page |
| `DISCOVER_MAX_ITEMS_PER_SOURCE` | `10` | newest feed items handled per run |
| `FOUNDER_SEARCH_ENABLED` | `false` | web-search fallback for founder names |
| `FIRECRAWL_API_KEY` | empty | Firecrawl Search API key (preferred when set) |
| `BRAVE_SEARCH_API_KEY` | empty | Brave Search API key (used when Firecrawl is unset) |

## Queues and schedule

BullMQ queues: `discover`, `resolve-domain`, `enrich-company`, `guess-emails`,
plus `dead-letter`. Jobs retry with the shared full-jitter backoff; exhausted
jobs are copied to the dead-letter queue and **stay retryable** - companies are
never marked skipped because of an infrastructure failure.

The `discover` queue has a repeatable job every `DISCOVER_INTERVAL_MS`
(idempotent `upsertJobScheduler` on boot). If you prefer an external trigger,
see `deploy/crontab.example` and `deploy/github-actions-cron.example.yml`
(`npm run discover:once`).

## API

All `/v1` routes need `x-api-key` (one of `EMAIL_API_KEYS`); `/metrics` and
`/healthz` are open.

- `GET /v1/companies?status=&since=&needs_contact=&limit=` - read-only list,
  suppression applied.
- `GET /v1/companies/:id` - founders, emails with tier + confidence,
  `linkedinUrl`, `skipReason`.
- `GET|POST|DELETE /v1/suppressions[...]` - opt-outs by email or domain.
- `POST /v1/email-guess`, `GET /v1/email-guess/:id`.
- `GET /v1/status`, `GET /v1/admin/dlq`, `POST /v1/admin/dlq/:id/replay`,
  `POST /v1/admin/queues/:name/pause|resume`.
- `GET /metrics` - Prometheus exposition: jobs by queue/state, 429s per host,
  emails by tier/status, source success rate, verification latency histogram,
  LLM tokens and estimated cost.

## Runbook

### Replay the dead-letter queue

```bash
curl -s -H "x-api-key: $LEADGEN_API_KEY" localhost:4100/v1/admin/dlq | jq
curl -s -X POST -H "x-api-key: $LEADGEN_API_KEY" \
  localhost:4100/v1/admin/dlq/<job-id>/replay | jq
```

The replay re-adds the original payload to its origin queue with the normal
attempts/backoff. Companies are not marked skipped while a job sits in the DLQ,
so replay is safe at any time.

### Rotate API keys

1. Add a second key: `EMAIL_API_KEYS=new-key,old-key` and restart the API.
2. Move clients to the new key.
3. Remove the old key from the list and restart - the old key stops working
   immediately (keys are read at boot).

Rate-limit buckets are per key and in-process, so they reset on restart.

### SMTP port 25 blocked

The API alerts (kind `smtp_port_blocked`) when TCP/25 is unreachable at boot.
Options, in order:

1. Configure the third-party verifier (`EMAIL_VERIFIER_URL` +
   `EMAIL_VERIFIER_API_KEY`) - it is used when SMTP is blocked/throttled or the
   MX is Google/Microsoft.
2. Use an SMTP relay that listens on another port and set `SMTP_PORT`.
3. Ask your host/ISP to unblock outbound 25 (many VPS providers do on request).

Never work around it by sending mail: this service only probes `RCPT TO`.

## Responsible use

- **B2B relevance only.** Use this to reach founders about a specific role or
  product context. Do not profile or contact people outside that scope.
- **Guessed addresses are unverified.** Every tier below `site_founder` is a
  guess (`guess`/`generic` are flagged). Treat them as unverified until a
  human confirms, and never send to them blindly.
- **Honor opt-outs.** Any reply like "stop", "unsubscribe" or "remove me" means
  add the address/domain to the suppression list (`POST /v1/suppressions`).
  All workers and read endpoints honor it.
- **Comply with the law.** Depending on where you and the recipient are:
  CAN-SPAM (accurate headers, real postal address, working unsubscribe,
  honor it within 10 business days), GDPR (lawful basis, data minimization,
  erasure requests), and India's DPDP Act (notice, consent or legitimate use,
  deletion requests). Suppression is the mechanism for erasure of contact data.
- **Be polite.** Respect robots.txt, the per-host rate limits and the
  retry/backoff policy; do not raise them to hammer a site.

## Layout

```
src/
  api/            Fastify app + routes (healthz, email-guess, admin, companies, suppressions, metrics)
  cli/            status + discover:once
  db/             drizzle schema, clients and stores
  lib/            pipeline libraries (discover, resolve, enrich, email finder, verifiers, metrics)
  sources/        RSS source + HTML/text helpers
  workers/        BullMQ processors and schedulers
drizzle/          SQL migrations
evals/            offline-replay eval harness (real dataset is gitignored)
tests/            unit + fixture end-to-end tests
deploy/           optional cron / GitHub Actions examples
```
