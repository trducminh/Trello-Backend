# TaskBoard Backend

Express + TypeScript + Prisma (PostgreSQL 16) + Redis + MinIO. API contract: `.claude/plans/api-contract.md` (workspace root).

## Setup (local dev)

1. Start Postgres, Redis, MinIO: `docker compose -f ../Trello-Infra/docker-compose.dev.yml --env-file ../Trello-Infra/.env up -d`
2. `cp .env.example .env` and adjust values (DB/MinIO credentials must match the Infra `.env`).
3. `npm install`
4. `npm run prisma:migrate` (applies `prisma/migrations`) then `npm run prisma:seed`
5. `npm run dev` -> http://localhost:4000/api, Swagger UI at `/api/docs`

Seed accounts: `admin@taskboard.local / Admin@12345` (SUPER_ADMIN), `demo@taskboard.local / Demo@12345`.

## Scripts

| Script | Purpose |
|---|---|
| `dev` | tsx watch `src/server.ts` |
| `build` / `start` | compile to `dist/` / run compiled server |
| `test` | vitest (unit + supertest with mocked Prisma/Redis, no DB needed) |
| `lint` / `typecheck` | eslint / `tsc --noEmit` |
| `prisma:migrate` / `prisma:deploy` | `migrate dev` / `migrate deploy` |
| `prisma:seed` | idempotent seed |

Verify/reset links are logged (no SMTP). The Docker image runs `prisma migrate deploy` before starting.
