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
| Simulated signal controller (per junction) | http://localhost:4000/api/controller/simulator/JUNCTION_A |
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
| `npm test` | ✓ all tests (needs the test database) | ✓ unit tests (jsdom, no backend needed) |
| `npm run test:unit` | ✓ no database needed | – |
| `npm run test:integration` | ✓ real PostgreSQL | – |
| `npm run test:coverage` | ✓ all tests with V8 coverage; fails below 85 % lines overall or 95 % in `src/domain` (HTML report in `coverage/`) | – |
| `npm run build` | ✓ | ✓ |
| `npm run openapi:export` | ✓ writes `docs/api/openapi.json` | – |
| `npm run simulate` | ✓ prints a timed state-machine trace (no database) | – |
| `npm run telemetry:burst` | ✓ parallel duplicate/arrival/clearance burst against a running API (`-- --junction J --vehicles N --url U`) | – |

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

*Implemented and verified. Every input that can change a junction (telemetry, operator
commands, controller feedback, timer ticks, the simulator, crash recovery) goes through the same
per-junction executor and one-transaction pattern, and controller commands go through a
transactional outbox.*

**Controller path.**
- **Commit first, then act.** The state machine's decisions are saved in one transaction: new
  state (optimistic `revision` check), resolution of the previous command, the new command
  (outbox row in `controller_commands`) and audit entries. Only after commit is the command
  sent to the controller and timers armed. A periodic sweep re-sends committed commands that
  were never dispatched, and ticks junctions whose acknowledgement deadline passed.
- **One unconfirmed command per junction.** The database enforces this with a partial unique
  index.
- **Timers only enqueue work.** A timer just queues a TICK for its junction; the state machine
  re-derives what is due from stored deadlines.

**Layers (modular monolith).** Code is split into four layers:
- **Transport** (`api/`): routes, Zod validation, serialization, errors and Swagger, with no
  business logic.
- **Application** (`application/`): use cases, ports, and orchestration of transactions and the
  executor.
- **Domain** (`domain/`): pure, deterministic TypeScript for the state machine, safety kernel,
  vehicle presence, scheduling and arbitration. It has no Express, Prisma, HTTP, clock or timer
  imports; ESLint and an architecture test enforce this.
- **Infrastructure:** Prisma repositories, the executor, the clock, timers, the maintenance
  sweep and the simulated controller.

The composition root (`backend/src/composition-root.ts`) wires these together; the junction id
is always a parameter, and `JUNCTION_A` is named only by the seed (an architecture test checks
this).

**Concurrency strategy.** Telemetry events can arrive milliseconds apart, duplicated, out of
order, or for the same vehicle at once. Five layers of protection keep the data correct:

1. **Per-junction serial executor.** Every write for a junction runs through
   `JunctionExecutor.run(junctionId, task)`, a FIFO promise chain per junction. Tasks for one
   junction never overlap, while different junctions run in parallel. Idle chains are removed. A
   junction with 1,000 queued tasks answers 503 `SERVICE_BUSY` instead of growing without bound.
2. **One transaction per event.** Inside the task, the event row, the vehicle's presence row and
   the audit entry are written in a single database transaction. They commit together or not at
   all. State is re-read inside the transaction, never cached between requests.
3. **Database uniqueness as a backstop.** `event_id` is a primary key, and so is
   `(junction_id, vehicle_id)` on vehicles. If two requests with the same `event_id` race (for
   example, sent to two different junctions), the loser's insert fails. It then reloads the
   winner's stored outcome and answers duplicate, or 409 if the payload differs.
4. **Optimistic guard on vehicle rows.** A vehicle row is only updated if its sequence number is
   still the one that was read. With the executor bypassed in a deliberate mutation test, racing
   writes were refused with errors rather than silently corrupting state.
5. **Derived queues.** Queue length is `COUNT` of active vehicles per direction, never a counter
   that is incremented or decremented. It cannot drift or go negative.

Concurrency tests send real parallel HTTP requests:
- 10 identical events give 1 applied and 9 duplicates;
- 10 conflicting payloads with one `event_id` give 1 applied and 9 × 409;
- 50 simultaneous arrivals are all counted;
- shuffled arrivals and clearances end with an empty queue;
- 20 out-of-order events for one vehicle end in its highest-sequence state;
- two junctions under load stay independent;
- simultaneous operator commands, controller ACKs racing the ACK timeout, and telemetry bursts
  that trigger scheduler re-evaluations all end in one consistent, audited state.

`npm run telemetry:burst` repeats this against a running backend. Throughput for a single
junction is roughly 60–80 events per second, because each junction's events are processed one
at a time; separate junctions are processed in parallel.

**Load check (hardening phase, host server on the test database).**

| Run | Result |
|---|---|
| 200 vehicles on one junction, every event sent twice (400 parallel requests per phase) | arrivals 7.1 s, clearances 10.6 s; 200 applied + 200 duplicates each; queue 200 → 0 |
| 3 junctions at once, 60 vehicles each (360 simultaneous requests per phase) | 4.3–5.1 s per phase per junction; all checks passed; junctions independent |
| Hard kill during a 300-vehicle burst | 114 events committed before the kill; after restart, 114 active vehicles, no duplicates, no lost or half-written event; recovery ran before the first request; a fresh burst on the same junction passed |

About 1,200 simultaneous new connections (3 × 400) got some connections refused at the TCP level
(`ECONNREFUSED`): the requests never reached the application, and no partial state was
written. Real controllers or a reverse proxy would hold persistent connections and retry.

**Scope: single backend instance.** The executor is in-process. Running several backend
replicas would need per-junction leadership, such as PostgreSQL advisory locks or partitioning
junctions across instances. The database constraints would still prevent duplicates, but not
interleaving.

**Idempotency and ordering (ED-009, ED-010).**
- A resent `event_id` returns the stored outcome with `duplicate: true`. A reused `event_id`
  with a different payload returns 409 `EVENT_ID_CONFLICT`. Both still hold after a restart.
- Sequence numbers are tracked per vehicle per junction. An event that isn't newer is
  `IGNORED_STALE`.
- A clearance that arrives before its arrival leaves a marker, so the late arrival is ignored
  and the queue never shows a phantom vehicle.

**Operator console (`frontend/`).** The console only submits intents through the same public API
and never decides anything itself; every safety rule stays in the backend.
- **Talks to the backend directly.** The browser calls `NEXT_PUBLIC_API_BASE_URL` (CORS allows
  the console's origin). One `apiFetch` validates every response with Zod schemas that mirror
  the exported OpenAPI document. A unit test compares that mirror with `docs/api/openapi.json`,
  so a backend change cannot silently break a screen.
- **Live data by polling** (TanStack Query): the selected junction's snapshot every 1 s (fast
  enough to see the 5 s yellow and 2 s all-red), health and the junction list every 5 s.
  Polling pauses while the tab is hidden.
- **Live intersection view.** An animated top-down crossroads (SVG + Framer Motion). Each
  approach's lamps show the colour the controller **confirmed**; a small marker shows the colour
  **commanded**, ringed while unconfirmed. An unknown state is drawn as "?", never as red or
  green. Queued vehicles appear as chips (emergency vehicles outlined in red). A moving outline
  marks a command waiting for acknowledgement, with a countdown to its deadline. Banners explain
  fail-safe (with the fault reason), emergency preemption and manual override. A scheduling panel
  shows each axis's score, oldest wait, starvation and the green time against min/max green.
  Countdowns use the backend's `server_time`, so a wrong PC clock cannot distort them.
  Animations follow the operating system's "reduce motion" setting.
- **Controls (intents only).** A Traffic panel sends arrivals and clearances (approach + vehicle
  type, emergency vehicles with their own button; the console remembers the vehicles it sent so
  it can clear them, and can clear any vehicle by id). An Operator panel requests manual green per
  axis with a duration and returns to automatic, or resets a fault. A Controller panel plays the
  PLC: online/offline, automatic or manual acknowledgement (ACK/NACK the pending command; the view
  refreshes every 250 ms meanwhile because the deadline is 3 s), and one-shot failures (NACK, no
  response, misreport). Refusals such as `EMERGENCY_ACTIVE` are explained in plain words; the UI
  never pre-blocks what the backend decides.
- **Concurrent stress test (1 click).** Fires five requests in the same instant: a truck, an
  emergency vehicle, a manual override, the truck's event again (duplicate) and a forklift. It
  shows each response and then watches the junction for 10 s. The verdict checks that the
  duplicate counted once, the queue grew by exactly 3, the emergency won over the manual
  request (whichever was processed first), the junction serves the emergency, and no conflicting
  greens or illegal transitions were observed. In live runs all five started within 1.3 ms.
- **Audit history (tab).** `/junctions/<id>/history` shows the append-only audit log newest
  first, filtered on the server by event type (25 types, grouped), direction, mode and time
  range. Filters live in the URL, so a filtered view can be reloaded or shared. Each entry has a
  plain-word summary ("Goal all red → North–South green: score advantage (NS 120 vs EW 30
  pts)", "Fault: no acknowledgement in time → fail-safe"), its mode, direction and actor, and
  expands to the full recorded details and request id. Older entries load with the backend's
  keyset cursor; the first page refreshes every 3 s (can be paused).
- **Honest under failure.** If the backend is unreachable, a banner says so and retries
  automatically. The last known values stay visible but are marked "out of date" and faded, so a
  stale "Online / In sync" is never mistaken for the current state. Errors show the backend's
  code and request id for log correlation.
- **The selected junction is in the URL** (`/junctions/<id>`), so a reload or a shared link
  keeps it.

## 2. Scheduling & State Machine

*State machine and safety kernel implemented (pure domain, `backend/src/domain/`) and wired to
the database, timers and the simulated controller (`POST /api/controller/ack`,
`/api/controller/simulator/:id`). The deterministic scheduler is implemented and drives the
signals from telemetry queues; emergency preemption and manual override are implemented.*
Details:
`docs/engineering-decisions.md`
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
  ONLINE/OFFLINE, fault reset, emergency updates, manual green / return to automatic, and
  recovery after a restart.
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

**Scheduling (implemented, `backend/src/domain/scheduling/scheduler.ts`).** The scheduler is a
pure function of the junction state, the waiting vehicles and the time. It only chooses the
**goal** (ALL_RED, NS_GREEN or EW_GREEN). The state machine and kernel above decide when and
how the signals actually change, so scheduling can never shorten a clearance.

*Scoring formula:*

```text
points(vehicle) = 10 + priority(type) + min(wait_s, 300)
priority:  TRUCK 30 · FORKLIFT 20 · EMPLOYEE_VEHICLE 10
           (EMERGENCY vehicles are not scored: they preempt through EMERGENCY mode, below)
wait_s:    whole seconds since the server received the arrival
score(axis) = Σ points over waiting vehicles on that axis (NS = NORTH+SOUTH, EW = EAST+WEST)
starved(axis) = its oldest vehicle has waited ≥ 45 s
```

*Decision rules.* The scheduler acts only in AUTOMATIC mode and when the junction is settled:
no pending command, and the confirmed state equals the goal.

| Situation | Decision |
|---|---|
| ALL_RED, no demand | Rest in ALL_RED |
| ALL_RED, demand | Green for the best axis: starved first, then higher score, then longer-waiting oldest vehicle, then NS |
| Green, other axis empty | Hold (rest in the current green) |
| Green for less than MIN_GREEN (10 s) | Hold; re-check at 10 s |
| Other axis starved · green ≥ MAX_GREEN (60 s) · current axis empty · score(other) ≥ score(current) + 20 | Switch: yellow ≥ 5 s → all-red ≥ 2 s → other green |
| Otherwise | Hold; re-check every 1 s (scores grow with waiting time) |

Re-evaluation is event-driven: after every input (telemetry that changes a queue, controller
feedback, timer tick), in the same transaction. A timer wakes the junction only for the next
re-check, so nothing ever polls or sleeps.

*Worked example.* EW is green with one forklift (30 points). Three trucks arrive on NS (3 × 40 =
120). The 20-point margin is met, but EW has been green for only 6 s, so it holds. At 10 s the
rule fires: `SCORE_ADVANTAGE`. The audit `GOAL_CHANGED` entry records both scores and the
elapsed green. The kernel then runs EW_YELLOW (5 s) → ALL_RED (2 s) → NS_GREEN. This was
reproduced live in real time.

*Guarantees, checked by property tests over the real state machine and scheduler with random
and rush-hour traffic:*
- No vehicle waits longer than about 54.6 s (starvation 45 s + 1 s re-check + 7 s clearance +
  confirmations).
- The junction never switches away from a green before MIN_GREEN.
- Decisions are deterministic.

Every decision is audited with its reason: `INITIAL_DEMAND`, `SCORE_ADVANTAGE`, `STARVATION`,
`MAX_GREEN` or `CURRENT_AXIS_EMPTY`. The snapshot's `scheduling` block shows the live inputs.

**Emergency and manual arbitration (implemented, ED-013, ED-014, ED-066 to ED-070).** Both are
modes of the same state machine, and both only set the goal, so the kernel still enforces every
yellow and all-red.

| Situation | Behaviour |
|---|---|
| EMERGENCY vehicle waiting (telemetry) | Mode EMERGENCY. Goal = green for the axis of the **oldest** waiting emergency (FIFO). Minimum green is ignored (a 1 s-old green is cut short); clearance never is. A transition already under way is redirected, never interrupted. |
| Last emergency cleared | A still-valid manual override resumes (MANUAL), otherwise AUTOMATIC |
| Emergency while DEGRADED | Recorded (`EMERGENCY_DURING_FAULT`); no green. After the fault reset the emergency is served first. |
| `MANUAL_GREEN_REQUEST` (`POST /api/junctions/:id/commands`) | Mode MANUAL, goal = that axis's green, expiry 10–900 s (default 120). The same axis again refreshes the expiry. 409 `EMERGENCY_ACTIVE`, `JUNCTION_DEGRADED` or `MANUAL_TRANSITION_IN_PROGRESS` (the other axis while a manual change is under way). |
| Manual expiry | Back to AUTOMATIC. The expiry keeps running during an emergency. |
| `RETURN_TO_AUTOMATIC` | MANUAL → AUTOMATIC; AUTOMATIC → no change; EMERGENCY → cancels the suspended override; DEGRADED → fault reset (409 `RECOVERY_PRECONDITIONS_NOT_MET` until the controller is ONLINE, ALL_RED is confirmed and nothing is pending) |
| Fault while MANUAL | The override is cancelled; the operator re-requests it after the reset |

Operator commands are idempotent by `command_id`: a repeat returns the stored outcome, 409s
included, and a reused id with a different payload is 409 `COMMAND_ID_CONFLICT`. Every command
is audited with actor `operator:<operator_id>`. The state machine also refuses, on its own, any
goal that contradicts the emergency axis or the manual override, whoever asks. This defence in
depth was added after a property test found the gap.

## 3. Crash Recovery Protocol

*Implemented* (ED-018, ED-071 to ED-074): `RECOVERY_STARTED` in the state machine; startup in
`backend/src/server.ts`.

**What survives a crash.** Everything that matters is in PostgreSQL and is written in the same
transaction as the decision that produced it:
- junction mode, goal, desired and confirmed actual aspect with its confirmation time;
- the pending command and its deadline;
- possible aspects, emergency axis, manual override and its expiry;
- vehicle presence (queues), telemetry and operator-command de-duplication;
- the append-only audit log.

Timers, the executor and the simulator are in memory only and are rebuilt.

**The core rule: nothing unconfirmed is trusted.** On startup, **before the HTTP server accepts a
single request**, every junction receives a `RECOVERY_STARTED` event:

1. **Abandon** the command that was pending at the crash (`ABANDONED`, reason `RESTART`). It
   may or may not have executed, so it is never confirmed after the fact; a late ACK for it is
   ignored and audited.
2. **Forget the actual state.** It becomes UNKNOWN, but the junction remembers every aspect the
   signals *might* be showing: the last confirmed aspect plus the abandoned command's target.
   The controller is UNKNOWN until it answers again, and greens require a confirmed ONLINE
   controller.
3. **Expire** any manual override whose time ran out during the outage.
4. **Descend conservatively** through the normal planner and safety kernel, never a special
   path. If an axis might be green or yellow, it is cleared through its own **YELLOW**, then
   **ALL_RED**. Every hold (yellow ≥ 5 s, all-red ≥ 2 s) restarts from the **fresh**
   confirmation; time before the crash is never counted. If nothing could be showing, ALL_RED is
   simply re-confirmed (held 2 s).
5. **Resume the persisted mode and goal.** AUTOMATIC lets the scheduler continue, MANUAL
   resumes its axis if not expired, EMERGENCY serves the waiting emergency, and DEGRADED stays
   degraded (a fault needs an operator reset even across restarts).

Any failure during recovery (NACK, no ACK within 3 s, controller OFFLINE, conflicting report)
is an ordinary fault: DEGRADED and fail-safe. If recovery cannot run at all (database
unreachable), the process exits and Docker restarts it; no traffic is served in an unknown
state.

**Mid-transition cases:**

| Crash while… | Possible aspects | Recovery sequence |
|---|---|---|
| NS green confirmed, nothing pending | NS_GREEN | NS_YELLOW (5 s) → ALL_RED (2 s) → resume goal |
| NS green, NS_YELLOW sent but unconfirmed | NS_GREEN, NS_YELLOW | abandon → NS_YELLOW (5 s fresh) → ALL_RED (2 s) → resume |
| NS yellow confirmed, ALL_RED unconfirmed | NS_YELLOW, ALL_RED | abandon → NS_YELLOW again (5 s fresh) → ALL_RED → resume |
| ALL_RED confirmed, EW_GREEN unconfirmed | ALL_RED, EW_GREEN | abandon → EW_YELLOW (5 s) → ALL_RED (2 s) → resume |
| ALL_RED confirmed, nothing pending | ALL_RED | ALL_RED re-confirmed (2 s) → resume |
| Already DEGRADED (fail-safe descent) | as recorded | descent restarts; stays DEGRADED until an operator reset |

**Verified:**
- 10 unit tests, one per starting point.
- A `restart` action in the 5,000-run safety property test: after any restart, nothing
  unconfirmed survives and no green is commanded.
- Integration tests with a second application instance on the same database.
- A mutation check: a recovery that trusts the pre-crash state fails 11 tests.
- **Two real crash drills:**
  1. A server process was hard-killed while NS_YELLOW was unconfirmed. The yellow was abandoned
     and re-issued; ALL_RED followed after 5.0 s and the resumed EW_GREEN after 2.1 s.
  2. `docker compose kill backend` during a fail-safe descent. The descent restarted with fresh
     holds, the junction stayed DEGRADED, and the audit history was intact.
  3. A server hard-killed during a 300-vehicle telemetry burst (hardening phase). Every event
     committed before the kill was intact after the restart, none half-written or duplicated.
     The queue matched the stored arrivals exactly.

## 4. Assumptions / Questions / Requirement Issues

All assumptions are recorded in `docs/engineering-decisions.md`.

**Open questions for the assessors:**
- The meaning of "Bay Interlock": interpreted as signal-phase interlocking.
- AGVs don't appear in the `vehicle_type` enum: a strict four-type enum is used, and `AGV` is
  rejected with 400.
- The scope of `sequence_no`: interpreted as per vehicle per junction.

**Telemetry assumptions (ED-048 to ED-055):**
- `junction_id` and `direction` are part of the telemetry payload.
- Wait time is measured from the server's receive time. Device timestamps are stored for audit,
  and rejected if more than 60 s in the future.
- A clearance reporting a different direction or type than the vehicle's active visit still
  clears it, and the mismatch is audited. Rejecting it would leave a phantom vehicle queued
  forever.
- An arrival on a different approach while the vehicle is still active is rejected with 409
  `VEHICLE_STATE_CONFLICT`.
- A queue change triggers a re-evaluation after commit: emergency arbitration first, then the
  scheduler. EMERGENCY vehicles are not scored; they preempt through EMERGENCY mode.
- A fault cancels any manual override (ED-066); the operator re-requests it after the reset.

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
| Signal state machine and safety kernel (pure domain, unit + property tests, `npm run simulate`) | Done |
| Controller simulation: commands persisted and dispatched via outbox, `POST /api/controller/ack` (ACK/NACK/OFFLINE/ONLINE, delayed, late/stale/duplicate handling), simulator (AUTO/MANUAL ACK, failure injection), ACK timeout, DEGRADED + fail-safe descent | Done |
| Telemetry `POST /api/telemetry/events`: idempotent, out-of-order safe, derived queues in the snapshot | Done |
| Per-junction serial executor, one transaction per event, real parallel-request tests, `npm run telemetry:burst` | Done |
| Audit history `GET /api/junctions/:id/history`: filters, time range, keyset pagination | Done |
| Deterministic scheduling: scoring, starvation protection, min/max green, hysteresis; telemetry drives real signal changes | Done |
| Emergency preemption (FIFO, bypasses min green, never clearance; flagged when DEGRADED) | Done |
| Operator commands `POST /api/junctions/:id/commands`: manual green with expiry, return to automatic / fault reset; idempotent | Done |
| Crash recovery: recovery before serving traffic, abandon unconfirmed, conservative descent with fresh holds, resume persisted mode | Done |
| Backend hardening: coverage gate, API contract guards, documented error codes, dead-code removal, clean first-install check, load and restart-under-load checks | Done |
| Operator console foundation: typed API client (responses validated against the documented contract), junction switcher with the selection in the URL, create-junction form with server errors on the fields, backend health light, outage banner, stale data marked out of date | Done |
| Operator console: live intersection view (desired vs actual per approach, queues, mode, controller, pending command, emergency/manual/fault banners, scheduling inputs; 1 s polling, animated) | Done |
| Operator console: traffic, emergency, manual override and controller controls; 1-click concurrent stress test with verdict | Done |
| Operator console: filterable audit history (event type, direction, mode, time range; URL filters, summaries, details, paging, auto-refresh) | Done |

**Backend quality gate (hardening phase).**
- Clean `npm ci` (0 audit findings), then type-check, lint, format check and build all pass.
- 443 tests in 41 files pass on two consecutive full runs.
- Coverage (`npm run test:coverage`): 96.1 % lines, 91.2 % branches, 95.4 % statements and
  94.9 % functions; the domain is at 98.5–100 % lines.
- Heavier property runs pass: safety invariants at 10,000 sequences, presence and scheduling at
  2,000.
- A first install from an empty Docker volume works: migrations, seed, test database creation,
  recovery and every endpoint.

**Known limitations.**
- **No authentication or authorization (ED-021).** `operator_id` is self-declared. The
  controller-simulator endpoints are open, because they are a development tool standing in for
  real PLCs.
- **No rate limiting.** The only limits are the 16 KB body limit and the per-junction queue cap
  of 1,000 tasks (503 `SERVICE_BUSY`). Hundreds of simultaneous new connections from one host can
  be refused at the TCP level (see the load check in §1).
- **Single backend instance.** Several replicas would need per-junction leadership (§1).
- **`GET /api/junctions` is not paginated.** It is intended for a factory's tens of junctions.
- **Startup recovery time grows with the number of junctions.** About 900 junctions took about
  24–48 s on a development laptop, during which the API is not yet listening. This is by design:
  no traffic is served in an unknown state.
- **Simulator settings are not persisted.** They return to AUTO_ACK after a restart (ED-073).

**Next steps.**
- Final OpenAPI export and submission checklist.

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
