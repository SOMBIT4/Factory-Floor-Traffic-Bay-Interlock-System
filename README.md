# Factory Floor Traffic & Bay Interlock System

Backend-focused technical assessment for **CSI SMART TECH** (Backend Developer Intern, V3).

An event-driven backend controls the signals at internal factory junctions where forklifts,
trucks, employee vehicles and emergency vehicles share narrow corridors. It ingests vehicle
telemetry, accepts operator intents, schedules signal phases, and drives simulated PLC signal
controllers while enforcing hard safety invariants. An operator console visualises and exercises
the system.

> **Status:** backend foundation in place: PostgreSQL persistence, migrations and seed, junction
> API, Swagger/OpenAPI, structured logging and error handling. The signal state machine,
> telemetry, controller simulation, scheduling and the operator console are being implemented in
> phases; see [Implementation Status](#5-implementation-status--next-steps).

---

## Technology stack

| Area | Technology |
|---|---|
| Runtime | Node.js 24 LTS (24.20.0, pinned in `.nvmrc` and Docker images) |
| Backend | Express 5, TypeScript 6 (strict), Zod 4, Pino, Helmet, Vitest, Supertest |
| Persistence | PostgreSQL 17, Prisma 7 with the `pg` driver adapter |
| API docs | OpenAPI 3.1 generated from the Zod validation schemas, Swagger UI |
| Frontend | Next.js 16 (App Router), React 19, Tailwind CSS 4 |
| Tooling | ESLint, Prettier, Docker, Docker Compose, npm lockfiles |

## Repository layout

```text
factory-traffic-interlock/
├── backend/
│   ├── src/
│   │   ├── api/            routes, validators (Zod), serializers, middleware
│   │   ├── application/    use cases, ports, application errors
│   │   ├── domain/         pure, deterministic domain: junction/, safety/ (kernel, graph), control/ (state machine)
│   │   ├── infrastructure/ Prisma client and repositories, logging
│   │   ├── documentation/  OpenAPI document builder
│   │   ├── config/         validated environment
│   │   ├── composition-root.ts, app.ts, server.ts
│   │   └── generated/      Prisma client (generated, not committed)
│   ├── prisma/         schema, migrations, seed
│   ├── scripts/        OpenAPI export, test-database reset, state-machine simulation
│   └── tests/          unit/, property/, integration/, concurrency/, architecture/
├── frontend/           Next.js operator console
├── docker/postgres/    database initialisation scripts
├── docs/               requirements, engineering decisions, api/openapi.json
└── compose.yaml
```

## Prerequisites

- Docker Desktop (with Docker Compose v2) — running
- Node.js 24.20.0 and npm (only for running the apps outside Docker)

## Quick start (Docker)

```powershell
docker compose up --build
```

| Service | URL |
|---|---|
| Operator console | http://localhost:3000 |
| API documentation (Swagger UI) | http://localhost:4000/api-docs |
| OpenAPI document (JSON) | http://localhost:4000/api-docs.json |
| Backend health (includes database) | http://localhost:4000/api/health |
| PostgreSQL | `127.0.0.1:5432` (user `factory`, database `factory_traffic`) |

Startup order: `postgres` (healthy) → `migrate` (one-shot: applies migrations and runs the seed,
then exits 0) → `backend` (healthy) → `frontend`. The seed creates **Junction A** (`JUNCTION_A`)
if it does not exist; running `docker compose up` again changes nothing.

### Database migrations and seed

- Migrations live in `backend/prisma/migrations/` and are applied with `prisma migrate deploy`,
  which only applies pending migrations and never drops data. The `migrate` service does this on
  every `docker compose up`.
- `docker compose logs migrate` shows what was applied and whether the seed created anything.
- On the host (database in Docker): `cd backend; npm run db:deploy` (migrate + seed).
- The audit log is append-only: the database rejects `UPDATE`, `DELETE` and `TRUNCATE` on
  `audit_logs`.

No `.env` file is required: `compose.yaml` contains development-only defaults. To change ports
or credentials, copy `.env.example` to `.env` and edit it. If a local PostgreSQL installation
already uses port 5432, set `POSTGRES_HOST_PORT=5433` in `.env`.

Stop and clean up:

```powershell
docker compose stop    # stop containers, keep everything
docker compose down    # remove containers, KEEP the database volume
```

`docker compose down -v` deletes the database volume and all data. Do not use it unless you
intend to wipe the database.

## Local development (apps on the host, database in Docker)

```powershell
docker compose up -d postgres
cd backend;  copy .env.example .env; npm ci; npm run db:deploy; npm run dev   # http://localhost:4000
cd frontend; npm ci; npm run dev                                              # http://localhost:3000
```

`backend/.env` holds `DATABASE_URL` and `TEST_DATABASE_URL`. If you set `POSTGRES_HOST_PORT=5433`
in the root `.env`, change both URLs to port 5433. The Prisma client is generated automatically
before `dev`, `build`, `typecheck`, `lint` and `test` (`npm run prisma:generate`).

### Quality commands (run inside `backend/` or `frontend/`)

| Command | Backend | Frontend |
|---|---|---|
| `npm run typecheck` | ✓ | ✓ (runs `next typegen` first) |
| `npm run lint` | ✓ | ✓ |
| `npm run format:check` | ✓ | ✓ |
| `npm test` | ✓ all tests (needs the test database) | – (later) |
| `npm run test:unit` | ✓ no database needed | – |
| `npm run test:integration` | ✓ real PostgreSQL | – |
| `npm run build` | ✓ | ✓ |
| `npm run openapi:export` | ✓ writes `docs/api/openapi.json` | – |
| `npm run simulate` | ✓ prints a timed state-machine trace (no database) | – |

Property tests run 300 random sequences by default. For a heavier run, set `FC_NUM_RUNS`
(e.g. `$env:FC_NUM_RUNS=5000; npm run test:unit`). To replay a failure, set `FC_SEED` to the
seed fast-check prints.

### Environment variables

| File | Purpose |
|---|---|
| `.env.example` (root) | Compose overrides: credentials, host ports, frontend API URL |
| `backend/.env.example` | Backend on the host: `DATABASE_URL`, `TEST_DATABASE_URL`, `DATABASE_POOL_MAX`, `LOG_LEVEL`, `CORS_ORIGIN`, `PORT`, … |
| `frontend/.env.example` | Frontend on the host: `NEXT_PUBLIC_API_BASE_URL` |

`NEXT_PUBLIC_API_BASE_URL` is inlined into the browser bundle **at build time** and must be
reachable from the browser (e.g. `http://localhost:4000`, not `http://backend:4000`). After
changing it, rebuild the frontend image: `docker compose build frontend`.

### Test database

The integration-test database `factory_traffic_test` is created automatically the first time
the PostgreSQL volume is initialised. If the volume already existed before this script was
added, create it manually (an "already exists" error is harmless):

```powershell
docker compose exec postgres psql -U factory -d postgres -c "CREATE DATABASE factory_traffic_test"
```

Integration tests only ever target the database in `TEST_DATABASE_URL`. Before anything else they
check that its name ends in `_test` and differs from `DATABASE_URL`, then confirm
`current_database()` on the live connection. If either check fails, the whole run aborts
before any migration or test runs. Tests apply pending migrations (`migrate deploy`) and never
delete data; each test uses unique junction ids.

`npm run test:db:reset` (in `backend/`) empties and re-migrates the **test** database only, after
the same checks. Normal test runs do not need it.

---

## 1. Architecture & Concurrency Strategy

*Layering and persistence implemented; concurrency strategy is the approved design, implemented
from Phase 4.*

Modular monolith with four layers. **Transport** (`api/`: routes, Zod validation, serialization,
errors, Swagger) has no business logic. **Application** (`application/`: use cases, transactions,
per-junction serialization, transactional outbox). **Domain** (`domain/`: pure TypeScript
state machine, safety kernel, scheduling, arbitration — no Express, Prisma or HTTP imports,
enforced by ESLint and an architecture test). **Infrastructure** (Prisma repositories, timers,
simulated controller adapter).

Concurrency: every mutation for a junction (telemetry, operator command, controller feedback,
timer tick, recovery) runs through a per-junction serial executor inside a database transaction
with an optimistic `revision` check; database uniqueness constraints back up idempotency;
controller commands are written to an outbox in the same transaction and dispatched after
commit. Designed for a single backend instance.

## 2. Scheduling & State Machine

*State machine and safety kernel implemented (pure domain, `backend/src/domain/`); scheduling is
the approved design, implemented in a later phase.* Details: `docs/engineering-decisions.md`
ED-001 to ED-014 and ED-040 to ED-046.

**Signal model.** NORTH+SOUTH form the NS axis and EAST+WEST the EW axis. The junction shows one
of five aspects: `ALL_RED, NS_GREEN, NS_YELLOW, EW_GREEN, EW_YELLOW`. Conflicting greens cannot
even be represented, and at most one axis is ever non-red.

**Transition graph.** These are the only transitions that can be commanded:

```text
          ┌──────────────► NS_GREEN ──► NS_YELLOW ──┐
ALL_RED ──┤                                          ├──► ALL_RED
          └──────────────► EW_GREEN ──► EW_YELLOW ──┘
UNKNOWN ──► ALL_RED, or the yellow of an axis that may be active (fail-safe descent)
```

GREEN→GREEN, GREEN→ALL_RED (skipping yellow) and YELLOW→GREEN are impossible.

**Safety kernel.** Every command, whether automatic, emergency, manual, recovery or fail-safe,
is one step authorized by `authorize(state, target, now)` against the **confirmed** actual
state. It refuses:
- a second command while one is unconfirmed;
- any command to an OFFLINE controller;
- green while the junction is DEGRADED, the actual state is UNKNOWN, or the controller is not
  confirmed ONLINE;
- any edge outside the graph;
- any step before the clearance has elapsed: yellow is held at least `yellow_ms` (≥ 5 s) and
  all-red at least `all_red_ms` (≥ 2 s), both counted from the controller's ACK.

Minimum and maximum green are scheduling policy, not interlocks.

**State machine.** It is a pure reducer: `(state, event, {now, ids}) → {state, effects}`.
- **Events:** goal requests, time ticks, controller ACK/NACK (with optional reported signals),
  ONLINE/OFFLINE, and fault reset.
- **Effects:** issue a command, schedule a wake-up, and record an audit fact.
- **Fail-safe:** an ACK timeout (3 s), a NACK, OFFLINE, or a conflicting or mismatching report
  makes the junction DEGRADED. The actual state becomes UNKNOWN, and the junction descends to
  ALL_RED through the yellow of any axis that might be active. Greens are refused until an
  operator reset, which is accepted only once the controller is ONLINE, ALL_RED is confirmed
  and nothing is pending.
- **Determinism:** the domain cannot read the clock, generate random values or start timers.
  A lint rule forbids it, and an architecture test proves the rule works.

**Verification.** Unit tests cover every edge and every denial at its exact boundary.
fast-check property tests run thousands of random sequences of goals, clock jumps, correct,
late, forged or conflicting controller feedback, outages and resets, and check every safety
invariant after every event. A mutation check confirmed the tests fail when a hold is
shortened, a forbidden edge is added or the fail-safe rule is removed. `npm run simulate`
prints timed traces of normal operation and fault handling.

**Scheduling (planned).** Score per waiting vehicle is `10 + priority(type) + min(wait_s, 300)`,
with starvation protection after 45 s, min/max green and hysteresis. The scheduler will only set
goals; the state machine and kernel above decide when the signals actually change.

## 3. Crash Recovery Protocol

*Planned design (approved); implementation in progress.* See ED-018. On restart: abandon
unconfirmed commands, never resume a previous green blindly, command a conservative
YELLOW → ALL_RED descent with full intervals from fresh confirmation, then resume the persisted
mode.

## 4. Assumptions / Questions / Requirement Issues

Recorded in `docs/engineering-decisions.md`. Open questions for the assessors include: the meaning
of "Bay Interlock" (interpreted as signal-phase interlocking), AGVs not appearing in the
`vehicle_type` enum (strict four-type enum used), and the scope of `sequence_no` (per vehicle per
junction).

## 5. Implementation Status & Next Steps

| Area | Status |
|---|---|
| Project skeleton, tooling, Docker Compose, PostgreSQL 17 | Done |
| Domain import boundary (ESLint rule + architecture test) | Done |
| Persistence: Prisma 7 schema, migrations (Compose `migrate` service), idempotent seed of Junction A | Done |
| Junction API: `POST /api/junctions`, `GET /api/junctions`, `GET /api/junctions/:id` | Done |
| `GET /api/health` with database readiness (503 when the database is down) | Done |
| Swagger UI `/api-docs`, OpenAPI `/api-docs.json` (generated from the Zod schemas) | Done |
| Error envelope, request ids, structured logs, append-only audit log (database triggers) | Done |
| Test-database guard; unit, integration and concurrency tests | Done |
| Signal state machine and safety kernel (pure domain, unit + property tests, `npm run simulate`) | Done (not yet connected to the API or database; wired with the controller simulation) |
| Telemetry, controller simulation, scheduling, emergency/manual, crash recovery | Not started |
| Operator console | Not started (initialization screen only) |

Full traceability with per-requirement status: `docs/requirements.md`. Technical decisions:
`docs/engineering-decisions.md`.

## 6. AI / Tool Usage

- **Claude Code (Anthropic, Claude Opus 5.5)** is used as an engineering assistant: requirement
  analysis of the assessment PDF, architecture and decision proposals, project scaffolding,
  configuration, code, tests and documentation drafts.
- **Human review:** the project owner reviewed the requirement analysis, approved or amended every
  engineering decision, refined the setup plan, and performs all Git operations personally.
- **Validation:** every phase is checked with real command output (type-check, lint, tests, builds,
  Docker verification) and then manually tested by the project owner before it is merged.
  Manual verification status is tracked in `docs/requirements.md`.
