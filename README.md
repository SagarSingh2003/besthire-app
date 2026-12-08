# BestHire

Proof-of-work hiring platform: companies post jobs and pay a fee only when they hire;
candidates build a profile with proofs, get a matched feed, and apply with one click.

This repo contains both halves of the app:

```
backend/    Fastify 5 + TypeScript + Prisma/PostgreSQL API (OpenAPI at /docs)
frontend/   React 19 + TypeScript + Vite app
```

Each folder has its own README with details. Quick start:

## Backend (`backend/`)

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

## Frontend (`frontend/`)

```bash
cd frontend
npm install
npm run dev                # http://localhost:5173, proxies /api to :4000
```

Set `VITE_API_URL` to point the frontend at a deployed API instead of the local proxy.

## Deployment

- Backend: Fly.io (Docker + `prisma migrate deploy` on release)
- Frontend: Vercel (Vite static build, root directory `frontend/`)
