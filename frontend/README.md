# BestHire - frontend

React + TypeScript frontend for the BestHire API. Chat-first candidate experience
(BestHire AI, job carousel, Yes/No decisions, JD split pane), the post-signup choices
wizard, plus the dashboard, hidden-jobs board and company screens.

## Stack

- React 19 + TypeScript
- Vite
- Plain CSS with design tokens (`src/index.css`)
- [Lucide](https://lucide.dev) icons
- Inter + Instrument Serif, bundled locally through Fontsource

## Run

The API lives in `~/besthire` (Fastify + Prisma). Start it first:

```bash
cd ~/besthire
docker compose up -d      # PostgreSQL
npm run dev              # http://localhost:4000 (docs at /docs)
```

Then run the frontend:

```bash
npm install
npm run dev
```

Open http://localhost:5173. Vite proxies `/api` to `http://localhost:4000`, so there is no
CORS setup to do in development. To point at a deployed API instead, set `VITE_API_URL`
(see `.env.example`) and restart the dev server.

The backend seed now creates only an admin account (`admin@besthire.local / Admin123!`).
Register a candidate or company from the login screen to try those flows.

```bash
npm run build
npm run lint
```

## Flow

```
Login / Sign-up → (sign-up only) A/B choices wizard → Chat (default landing)
→ Jobs action → job carousel → Yes/No decisions
→ Show all list or click a card for the JD
```

Sidebar: Chat, Today's picks, Hidden jobs (candidate) or Applications, Posted jobs (company).

## What is wired to the backend

| UI | Backend |
|---|---|
| Login / sign-up | `POST /auth/login`, `POST /auth/register` (JWT stored in localStorage/sessionStorage) |
| Choices wizard | `GET /candidate/calibration`, `POST /candidate/calibration/response` |
| Chat → Jobs | `GET /candidate/feed` |
| Yes / No decisions | `POST /candidate/interests` |
| Today's picks | feed + apply-with-proof (`/candidate/jobs/:slug`, `/applications`) |
| JD pane → founder outreach | `/candidate/jobs/:id/contact`, `POST .../proof-ideas`, `POST .../outreach-draft` (leadgen contact + Gemini) |
| Writing samples (style mimicry) | `PUT /candidate/profile` `{ writingSamples }` |
| Hidden jobs | `GET /jobs` |
| Company screens | `/company/profile`, `/company/applications`, `/company/jobs` |

Chat text replies are still a demo: the API has no LLM chat endpoint, so non-jobs messages
return the dummy echo. Job descriptions in the JD pane are parsed from the real posting.

## Structure

```
src/
  api/            typed API client, endpoint wrappers and response types
  auth/           session context, login screen, choices-gate storage
  components/     shared UI: apply panel, company profile form, loading/error states
  App.tsx         auth gate + choices gate + view switching
  Login flow      auth/Login.tsx
  ChoiceCards.tsx post-signup A/B wizard (backend calibration)
  Chat.tsx        BestHire AI chat, Jobs carousel, Yes/No, all-jobs / JD split pane
  Sidebar.tsx     collapsible sidebar (Chat, Today's picks, Hidden jobs / company nav)
  Dashboard.tsx   candidate picks screen
  HiddenJobs.tsx  public job board
  CompanyDashboard.tsx  company application inbox
  CompanyJobs.tsx       company job management
  ui.tsx          small shared pieces (progress ring, switch, brand mark)
  index.css       tokens, layout and all component styles
```

`HANDOFF.md` is the original frontend handoff spec this rebuild follows.
