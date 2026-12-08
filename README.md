# BestHire

**Proof-of-work hiring.** Candidates prove what they can do, companies see the evidence, and BestHire gets paid only when someone actually gets hired.

[Backend](./backend) · [Frontend](./frontend) · [Lead generation](./backend/leadgen)

---

## Business model

A **success fee**, not a listing fee:

> When a candidate is hired through BestHire, the hiring company pays **10% of the candidate's annual salary**. Candidates use BestHire for free.

That single rule shapes everything else in this repo:

- Companies never pay to post, to see applications, or to shortlist - only on a **hire**.
- The fee is computed **server-side** from the salary snapshot at hire time (`round(annualSalary × feePercent / 100)`, `feePercent` default 10), never from a client-supplied number.
- A hire only becomes billable after **dual confirmation** (company marks hired **and** candidate confirms joining) plus **admin verification** - so nobody is invoiced for a hire that didn't happen.
- Because the fee depends on attribution, every application carries a public code (`BH-XXXXXX`), a frozen profile snapshot and a status history from day one.

## The product in one loop

```mermaid
flowchart LR
  C[Company posts a job<br/>or we surface a hidden one] --> F[Matched feed<br/>Yes / No + calibration]
  F --> A[One-click apply<br/>prefilled, frozen snapshot, BH code]
  A --> D[Company dashboard<br/>priority-sorted by fit + proof]
  D --> S[Shortlist → Interview → Offer]
  S --> H[Company marks hired<br/>salary snapshot + fee]
  H --> CC[Candidate confirms joining]
  CC --> V[Admin verifies]
  V --> I[Invoice 10% → Paid]
```

## Problems we solve

1. [Resumes are unverifiable claims](#1-resumes-are-unverifiable-claims)
2. [Matching is a black box](#2-matching-that-shows-its-work)
3. [Applying is a slog](#3-applying-in-one-click)
4. [Attribution disputes: who brought this hire?](#4-attribution-who-brought-this-hire)
5. [Fee disputes and unpayable invoices](#5-the-hire-record-and-the-placement-fee)
6. [The hidden job market: opportunities that never reach a job board](#6-the-hidden-job-market-scraping-for-opportunities)
7. [Outreach that founders ignore](#7-outreach-a-founder-would-actually-answer)
8. [The cold-start problem in onboarding](#8-onboarding-without-a-cold-start)
9. [Resume PDFs are hostile input](#9-treating-resume-pdfs-as-hostile-input)
10. [AI features that fail loudly or silently](#10-ai-that-degrades-gracefully)
11. [Scraping without becoming a menace](#11-scraping-without-becoming-a-menace)
12. [Losing work to a 429](#12-infrastructure-that-never-loses-a-company-to-a-429)

---

## Deep dives

### 1. Resumes are unverifiable claims

**Problem:** every resume says "10x engineer". Nothing in a PDF is checkable.

**What we built instead:** a profile made of **proofs of work** - links to repos, portfolios, shipped projects, certifications. The candidate submits `{ url, description }` only:

- `type` is **derived from the URL host** (`GITHUB_REPO`, `PORTFOLIO`, `PROJECT`, `CERT`, `OTHER`) - we don't ask people to tag themselves.
- `skills` are derived from description/URL tokens against a tech lexicon.
- Proof relevance feeds ranking: a relevant proof adds **+15**, a generic one **+5**, capped so proof can boost a good match to the top but never leapfrog a perfect fit.

Because the metadata is derived server-side from what the candidate actually linked, the proof bonus can't be gamed by typing keywords.

### 2. Matching that shows its work

**Problem:** job feeds are opaque. Candidates and companies both distrust "our AI matched you".

**Solution:** deterministic scoring first, LLM only as a re-ranker of a shortlist:

- **`coreScore` (0-100)** = required skills 50 + nice-to-have 10 + work-mode/location 20 + comp overlap 20. Missing data scores neutral, never zero.
- **`priorityScore`** = `coreScore` + proof bonus, snapshotted onto the application at apply time.
- Every feed item carries `fit: { level, matchedSkills, missingSkills, reasons, gaps }` - the "why" is part of the payload.
- The feed is deterministic over all jobs → **top-30 shortlist** → Gemini re-ranks **only that shortlist** using structured fields (no raw JD text, returned ids validated) → server-side **80/20 interleave**: ~20% of the first page is exploration from the lower shortlist, diversity first.
- No API key, or a Gemini failure? The feed falls back to deterministic order. The product never depends on the model.

### 3. Applying in one click

**Problem:** every application asks for the same data again, and candidates abandon at the form.

**Solution:** each job declares `applicationRequirements` (required profile fields + custom questions). `GET /applications/prefill/:jobId` returns what your profile already has and **only the missing fields**; the UI prompts just those. `POST /applications` re-validates everything server-side (never trust the prefill), merges answers, and stores:

- a **frozen `profileSnapshot`** of the profile + proofs + answers as submitted - later edits never rewrite what the company saw or what was attributed,
- the `BH-XXXXXX` code, the fit scores, and the salary expectation snapshot.

One candidate per job: `@@unique([jobId, candidateId])`.

### 4. Attribution: who brought this hire?

**Problem:** in recruiting, the fight is always "the candidate came from *us*". Without attribution, a success fee is uncollectable.

**Solution:** the application *is* the attribution record.

- Unique public code `BH-XXXXXX`, printed on every payload that touches the application.
- The frozen snapshot proves what was submitted and when.
- Every status change is an `ApplicationStatusHistory` row (from → to, actor, role, note).
- `HireRecord.applicationId` is **unique**: one hire per application, no double billing, no parallel claims.

### 5. The hire record and the placement fee

**Problem:** "we hired them, but not through you" is the default answer to any invoice.

**Solution:** a state machine with evidence at every step.

```mermaid
stateDiagram-v2
  [*] --> PENDING_CANDIDATE_CONFIRMATION: company marks hired (salary snapshot, fee computed)
  PENDING_CANDIDATE_CONFIRMATION --> CONFIRMED_BY_CANDIDATE: candidate confirms joining
  PENDING_CANDIDATE_CONFIRMATION --> REJECTED: candidate declines
  CONFIRMED_BY_CANDIDATE --> VERIFIED: admin verifies
  CONFIRMED_BY_CANDIDATE --> REJECTED: admin rejects
  VERIFIED --> INVOICED: invoice ref issued
  INVOICED --> PAID: payment ref recorded
  REJECTED --> [*]: application reopened
```

- The company can only mark hired from `OFFERED` - the anchor is a real offer the candidate accepted.
- At hire time the company **accepts the fee terms** (`feeAgreedAt`) and declares the annual salary; the fee is computed from it in `lib/fees.ts`.
- `salaryCheck` cross-checks the declared salary against the **posted range** and the **candidate's expectation** and flags anything suspicious for admin review before invoicing.
- The candidate must **confirm joining**, and an admin must verify - a rejected hire reopens the application instead of poisoning the pipeline.
- The admin dashboard aggregates `pipeline` (marked hired, not rejected), `verifiedUnpaid` (verified/invoiced), and `collected` fees.

### 6. The hidden job market: scraping for opportunities

**Problem:** most good roles never reach a job board. But funded startups are *announcing* themselves in funding news every day - they just don't post jobs yet.

**Solution:** a separate lead-generation service (`backend/leadgen`) that turns funding news into ranked, verified founder contacts:

```mermaid
flowchart LR
  RSS[RSS: TechCrunch, Entrackr,<br/>Inc42, Crunchbase] --> DQ[[discover]]
  DQ --> RQ[[resolve-domain]]
  RQ --> EQ[[enrich-company]]
  EQ --> GQ[[guess-emails]]
  GQ --> DB[(Postgres<br/>leadgen schema)]
  DB --> IMPORT[import-leadgen]
  IMPORT --> JOBS[SCRAPED job posts<br/>+ founder contact]
```

1. **discover** - funding articles from RSS; extract the company, skip non-funding and wrong pages, upsert.
2. **resolve-domain** - find and *verify* the company's real domain from article links or a search provider.
3. **enrich-company** - crawl the site (team/leadership pages first), extract LinkedIn, founders, email patterns and addresses, apply company-level filters.
4. **guess-emails** - rank candidate founder addresses and verify them (SMTP `RCPT TO` probe, or a third-party verifier), settling each company as `enriched` or `needs_contact`.

Then `scripts/import-leadgen.ts` brings them into the product as `SCRAPED` job posts:

- stable slug `scraped-<domain>` - idempotent, re-runs only refresh the text;
- the company blurb stands in for a JD **explicitly labelled as company info, not a job description** - we never invent a role;
- `inferredSkills` are stored separately and shown as inferred, never as requirements;
- the candidate sees the founder contact and can generate a grounded outreach draft.

This is how the "anti job board" finds opportunities before they are jobs.

### 7. Outreach a founder would actually answer

**Problem:** cold outreach is generic spam, and AI makes it worse.

**Solution:** drafts are grounded, not generated from vibes:

- the recipient comes from the leadgen pipeline (founder + verified-tier email), not from a guess pasted into a prompt;
- the draft is built from the candidate's **own** profile/resume and the specific job - high-impact points only, reframed, never invented;
- proof ideas for a job are generated the same way and validated server-side;
- notifications are in-app (a channel-abstracted `Notification` model - WhatsApp/email delivery is deliberately deferred), so we don't silently email anyone off-platform.

### 8. Onboarding without a cold start

**Problem:** a feed with no signals is a random list. Asking people to "set preferences" is worse.

**Solution:** calibration by **choices, not forms**. After the essentials, candidates answer three two-option scenarios (one pick, no skip): proof-required vs no-proof, startup vs MNC at equal pay, MNC + lower comp vs startup + higher comp. Compensation numbers come from the candidate's own profile; wording is fixed so answers are comparable. Preferences are derived with simple rules (no LLM) and contribute at most **+5** to feed ranking. The pairs are read together - MNC at equal pay but startup when it pays more = comp-sensitive; both MNC = stability-first.

### 9. Treating resume PDFs as hostile input

**Problem:** a PDF can hide text from humans while feeding it to an LLM: white-on-white, 1px fonts, text outside the page box, zero-width/bidi characters. This is a prompt-injection vector aimed straight at the extractor.

**Solution:** a sanitisation pipeline in `backend/src/lib/pdf.ts` before any model sees anything:

- 10-page / 30k-char caps;
- tiny-font and off-page spans dropped (counted and reported);
- zero-width and bidi control characters stripped;
- near-white text detected from the page operator list (fill colour vs `showText` glyphs) and flagged;
- the model is told the resume is **untrusted data**, and its output is **re-validated**: lengths and ranges capped, links only accepted if they literally appear in the text.

The extraction returns a *suggestion* only - the candidate reviews and saves it. Nothing is auto-written to the profile.

### 10. AI that degrades gracefully

**Problem:** an LLM is an unreliable dependency. The product must not be.

**Solution:** every AI feature is optional and has a deterministic fallback:

- feed re-rank → deterministic score order;
- resume extraction → regex-proven heuristic prefill with an explicit warning;
- chat routing → keyword routing;
- `geminiJson` returns `null` on any failure (not configured, timeout, rate limit, bad JSON) and callers handle it;
- on `404` (model not available to this key) an optional fallback model is tried once;
- on `400` caused by an unsupported `thinkingConfig`, the request retries once without it;
- failures are logged with model, HTTP status, elapsed time, prompt size and a truncated body - never the key;
- timeouts are capped (20s for extraction) so a slow model degrades to the fallback instead of eating the whole request budget.

### 11. Scraping without becoming a menace

**Problem:** contact discovery at scale is one bad script away from hammering sites, spamming inboxes, and breaking the law.

**Solution:** the pipeline is polite by construction and the README documents the limits:

- **robots.txt respected** (cached), per-host **token bucket** rate limits, full-jitter exponential backoff with a cap, redirect and timeout limits;
- SMTP verification only probes `RCPT TO` - **never sends `DATA`**, never delivers mail;
- **suppression lists** by email or domain are honoured by every worker and read endpoint - the mechanism for opt-outs and GDPR/DPDP erasure requests;
- email tiers are explicit (`site_founder` vs guesses) - unverified addresses are flagged, not trusted;
- B2B relevance only, honest `User-Agent` with a contact address, and alerts (Slack) when a host starts returning 429s.

### 12. Infrastructure that never loses a company to a 429

**Problem:** a crawl network is flaky. If a transient failure marks a company "skipped", the pipeline silently loses it.

**Solution:** BullMQ queues with a **dead-letter queue that stays retryable** - exhausted jobs are copied to the DLQ, and companies are *never* marked skipped because of an infrastructure failure. Replay is safe at any time. On top of that:

- Postgres as the source of truth (traces per company, crawl log per HTTP attempt, events for skips, source runs);
- Prometheus metrics: jobs by queue/state, 429s per host, emails by tier/status, source success rate, verification latency, LLM tokens and estimated cost;
- an offline eval harness (`evals/`) that replays a real dataset against the extractor;
- a circuit breaker for SMTP, per-MX concurrency caps, and alerts for blocked port 25.

---

## Stack

| Piece | Tech |
|---|---|
| API | Fastify 5 + TypeScript, Zod validation, OpenAPI at `/docs` |
| Data | PostgreSQL + Prisma |
| Auth | JWT (bcrypt-hashed passwords) |
| Files | S3-compatible storage (presigned uploads), MinIO locally |
| Frontend | React 19 + TypeScript + Vite, plain CSS with design tokens |
| Leadgen | Fastify 5 + Drizzle + BullMQ/Redis + SMTP verifier |
| AI | Google Gemini (optional everywhere) |

## Repo layout

```
backend/          BestHire API (Fastify + Prisma)
  leadgen/        lead generation service (funding news -> founder contacts)
frontend/         React web app
```

## Getting started

### Backend

```bash
cd backend
cp .env.example .env        # adjust DATABASE_URL / JWT_SECRET / S3_* / GEMINI_API_KEY
docker compose up -d       # PostgreSQL on localhost:5433
npm install
npx prisma migrate dev
npm run db:seed
npm run dev                # http://localhost:4000 (docs at /docs)
```

Seed admin account: `admin@besthire.local / Admin123!`

### Frontend

```bash
cd frontend
npm install
npm run dev                # http://localhost:5173, proxies /api to :4000
```

### Leadgen (optional)

See [backend/leadgen/README.md](./backend/leadgen/README.md) - it needs Redis plus its own Postgres schema.

## Deployment

- **Backend:** Fly.io - `backend/Dockerfile` (multi-stage, Node 22, listens on `0.0.0.0:8080`) and `backend/fly.toml` with `prisma migrate deploy` as the release command.
- **Frontend:** Vercel - static Vite build with `frontend/vercel.json` SPA rewrites; set `VITE_API_URL` to the deployed API.

## Docs

- [Backend README](./backend/README.md) - API surface, design notes, manual test flow
- [Frontend README](./frontend/README.md) - screens and what's wired to the API
- [Leadgen README](./backend/leadgen/README.md) - pipeline, runbook, responsible-use notes
- [Frontend handoff spec](./frontend/HANDOFF.md)
