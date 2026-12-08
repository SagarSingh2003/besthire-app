# BestHire Backend (PoC)

Proof-of-work hiring platform API. Companies pay BestHire **10% of annual salary** for a
candidate hired through the platform; candidates use it free. The core loop:

Company posts a public JD → candidate builds a structured profile + proof links → matched
job feed (Yes/No + onboarding choice calibration) → one-click apply (profile prefilled,
only missing fields prompted, frozen snapshot, `BH-XXXXXX` code) → company dashboard
prioritizes by core fit + proof bonus → shortlist/interview/offer → company marks hired →
candidate confirms joining → admin verifies → invoiced → paid.

## Stack

Fastify 5 + TypeScript, Prisma + PostgreSQL, JWT auth, Zod validation, OpenAPI at `/docs`.

## Run it

```bash
cp .env.example .env        # adjust DATABASE_URL / JWT_SECRET / S3_* / GEMINI_API_KEY
docker compose up -d        # PostgreSQL on localhost:5433
npm install
npx prisma migrate dev
npm run db:seed
npm run dev                 # http://localhost:4000  (docs at /docs)
```

Resume upload needs an S3-compatible bucket (MinIO locally, S3/R2 in prod) via the `S3_*`
variables; AI features (resume extraction + feed reranking) need `GEMINI_API_KEY`. Both are
optional: without them the API still works and the feed falls back to deterministic ranking.

Seed account: `admin@besthire.local / Admin123!`. The seed no longer creates demo
companies, jobs, applications or candidate accounts - register them from the app or API.

Full manual test (all curl endpoints in order):

```bash
./scripts/manual-flow.sh
# with resume upload: RESUME_PDF=/path/to/resume.pdf ./scripts/manual-flow.sh
```

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Watch-mode dev server (tsx) |
| `npm run build` / `npm start` | Compile + run |
| `npm test` | Unit tests for scoring, prefill, proof derivation, calibration |
| `npm run db:seed` | Seed demo companies, jobs, candidates, applications |
| `npm run db:studio` | Prisma Studio DB browser |
| `./scripts/manual-flow.sh` | End-to-end curl walkthrough (candidate -> company -> hire -> admin fee) |

## API summary (all under `/api`, OpenAPI at `/docs`)

- **Auth:** `POST /auth/register` (CANDIDATE|COMPANY), `POST /auth/login`, `GET /auth/me`
- **Candidate:** `GET|PUT /candidate/profile`, `GET /candidate/profile/completeness`,
  `GET /candidate/feed` (scored -> Gemini rerank -> 80/20 exploration, each item carries
  `fit: { level, matchedSkills, missingSkills, reasons, gaps }`), `GET /candidate/jobs/:slugOrId`
  (job + fit + prefill + your proofs + alreadyApplied), `POST /candidate/interests`,
  `GET /candidate/onboarding/matches`, `POST /candidate/onboarding/choice`,
  `CRUD /candidate/proofs` (`{ url, description }` only),
  `GET /candidate/calibration`, `POST /candidate/calibration/response`, `GET /candidate/calibration/preferences`,
  `POST /candidate/resume/upload-url`, `POST /candidate/resume/complete`, `POST /candidate/resume/extract`,
  `GET /candidate/resume/url`, `DELETE /candidate/resume`,
  `GET /candidate/jobs/:slugOrId/contact` (leadgen founder/email),
  `POST /candidate/jobs/:slugOrId/proof-ideas`, `POST /candidate/jobs/:slugOrId/outreach-draft`
- **Company:** `POST|GET /company/profile`, `CRUD+publish/close /company/jobs`,
  `GET /company/applications` (priority-sorted, filterable), `PATCH /company/applications/:id/status`,
  `POST /company/applications/:id/hire`, `GET /company/hires`
- **Public:** `GET /jobs` (search/filter), `GET /jobs/:slugOrId`, `GET /companies/:id`
- **Applications:** `GET /applications/prefill/:jobId`, `POST /applications`,
  `GET /candidate/applications[/:id]`, `POST /candidate/applications/:id/withdraw`
- **Hires:** `POST /candidate/hires/:id/confirm-joining|decline`, `GET /candidate/hires`
- **Admin:** `GET /admin/stats`, `GET /admin/hires`,
  `POST /admin/hires/:id/verify|reject|invoice|mark-paid`, `GET /admin/applications|users`
- **Notifications:** `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`

## Design notes

- **Attribution is the product.** Applications carry a public `BH-XXXXXX` code, a frozen
  profile snapshot, and a full status history. A `HireRecord` is unique per application,
  its fee is computed server-side from the salary snapshot, and it only becomes billable
  after dual confirmation (company marks hired + candidate confirms joining) and admin
  verification. Nothing is emailed off-platform.
- **Ranking:** `coreScore` (required skills 50 + nice-to-have 10 + work-mode/location 20 +
  comp overlap 20; missing data scored neutral) + proof bonus (+15 relevant / +5 generic,
  capped at 100). Proof boosts a good match to the top without leapfrogging a perfect fit.
- **One-click apply:** each job declares `applicationRequirements` (required profile fields +
  custom questions). `GET /applications/prefill/:jobId` returns what the profile already has
  and only the missing fields; `POST /applications` re-validates server-side.
- **Onboarding calibration:** after the essentials, candidates answer 3 two-option scenarios
  (one pick each, no skip): proof-required vs no-proof, startup vs MNC at equal pay, and
  MNC+lower comp vs startup+higher comp. Compensation numbers are dynamic from the profile;
  wording is fixed so answers are comparable. Preferences are derived with simple rules
  (no LLM) and contribute at most +5 to feed ranking. `(b)` and `(c)` are read together:
  MNC + MNC-low = stability-first; MNC at equal pay but startup when it pays more = comp-sensitive.
- **Feed:** deterministic score over all jobs -> top-30 shortlist -> Gemini reranks only that
  shortlist (structured fields, no raw JD text, ids validated) -> server-side 80/20 interleave:
  ~20% of the first page is exploration from the lower shortlist, diversity-first. No key or a
  Gemini failure simply falls back to deterministic order.
- **Proofs:** the API accepts only `{ url, description (<=300 chars) }`; `type` is derived from
  the URL host and `skills` from description/URL tokens against a tech lexicon. This keeps the
  proof-relevance bonus and company proof gates working without asking candidates to type tags.
- **Resume upload:** presigned PUT straight to a private bucket (backend never sees the bytes),
  object key scoped to `candidates/{profileId}/{uuid}.pdf`, type/size verified on completion.
  PDF text is sanitized before any LLM sees it: 10-page/30k-char caps, tiny-font/off-page spans
  dropped, zero-width/bidi characters stripped, near-white text flagged from the operator list.
  The model is told the resume is untrusted data, and its output is re-validated server-side
  (lengths/ranges capped; links only accepted if they literally appear in the text). Extraction
  returns a suggestion only - the candidate reviews and saves via `PUT /candidate/profile`.

## Explicitly deferred (v2)

WhatsApp connector (schema already stores phone + opt-in consent and a channel-abstracted
`Notification` model), AI-generated proof ideas/assignments + grading, Gmail invites, CSV
export, email delivery (notifications are in-app in v1), company member invites (PoC company =
single owner account), company-side `companySize` editing, DOCX resume parsing, OCR for scanned
PDFs.
