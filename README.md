# Factory Floor Traffic & Bay Interlock System

An event-driven backend and operator console that control the traffic signals at internal
factory junctions, where forklifts, trucks, employee vehicles and emergency vehicles share
narrow corridors. Built for the **CSI SMART TECH** Backend Developer Intern assessment (V3).

The backend ingests vehicle telemetry, accepts operator intents, schedules signal phases and
drives simulated PLC signal controllers. Throughout, it enforces hard safety invariants:
- never two conflicting greens;
- every change goes GREEN → YELLOW (≥ 5 s) → ALL-RED (≥ 2 s), timed from the controller's
  confirmation;
- fail-safe on any fault;
- nothing unconfirmed is trusted after a crash.

The operator console visualises and exercises all of it live.

> **Status: complete.** Every required backend and console feature is implemented and verified.
> 512 automated tests pass: 443 backend tests (unit, property, integration, real parallel
> requests, restart) and 69 frontend tests. Remaining items and known limitations are listed in
> [§5](#5-implementation-status--next-steps).
>
> **Deliverables:**
> - **Live demo:** see [Live deployment](#live-deployment).
> - **Source code:** this repository.
> - **README:** this file.
> - **API docs:** Swagger UI at `/api-docs`; [`docs/api/openapi.json`](docs/api/openapi.json)
>   (OpenAPI 3.1, importable into Postman); [`docs/api/README.md`](docs/api/README.md)
>   (endpoint guide and curl walkthrough).

## Live deployment

| Component | Hosted on | Technology |
|---|---|---|
| Operator console | Vercel | Next.js, React, TypeScript |
| Backend API | Render | Node.js, Express, TypeScript |
| Database | Neon | PostgreSQL 17, accessed through Prisma |
| API documentation | Render, served by the backend | Swagger UI and OpenAPI |

### Live links

- [Operator console](https://factory-floor-traffic-bay-interlock-six.vercel.app/): monitor
  junctions and use the simulator controls.
- [Swagger UI](https://factory-floor-traffic-bay-interlock-ql6k.onrender.com/api-docs/): explore
  and test the API endpoints.
- [OpenAPI specification](https://factory-floor-traffic-bay-interlock-ql6k.onrender.com/api-docs.json):
  download the machine-readable API definition.
- [API health check](https://factory-floor-traffic-bay-interlock-ql6k.onrender.com/api/health):
  check API and database connectivity.
- [Junction A](https://factory-floor-traffic-bay-interlock-ql6k.onrender.com/api/junctions/JUNCTION_A):
  view the seeded junction as JSON.

The frontend calls the Render API, which reads and writes junction data in Neon. The database
connection string is stored in the backend environment.

> **Note:** this is a public demo. There is no authentication (see
> [§4.2](#42-domain-and-safety-assumptions)), so all visitors share the same junctions and their
> state. To explore freely, create your own junction with **New junction** in the console. The
> backend must run as a single instance (see [§1.2](#12-race-condition-prevention)), so keep the
> Render service at one instance.

---

## Contents

- [Live deployment](#live-deployment)
- [Highlights](#highlights)
- [System overview](#system-overview)
- [Technology stack](#technology-stack)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Evaluate in 5 minutes](#evaluate-in-5-minutes)
- [Database design (ERD)](#database-design-erd)
- **Mandatory sections**
  - [1. Architecture & Concurrency Strategy](#1-architecture--concurrency-strategy)
  - [2. Scheduling & State Machine](#2-scheduling--state-machine)
  - [3. Crash Recovery Protocol](#3-crash-recovery-protocol)
  - [4. Assumptions / Questions / Requirement Issues](#4-assumptions--questions--requirement-issues)
  - [5. Implementation Status & Next Steps](#5-implementation-status--next-steps)
  - [6. AI / Tool Usage](#6-ai--tool-usage)
- [Testing strategy](#testing-strategy)
- [Development guide](#development-guide)
- [Further documentation](#further-documentation)

---

## Highlights

- **Safety kernel:** every command is checked by one pure function against the *confirmed*
  signal state and a fixed transition graph. Conflicting greens cannot even be represented.
- **Fail-safe by design:** NACK, ACK timeout (3 s), controller OFFLINE or a conflicting or
  mismatching report → **DEGRADED**. The actual state becomes UNKNOWN, the junction descends to
  all-red through yellow, and only an operator can reset it.
- **Concurrency-safe ingestion:** a per-junction serial executor, one database transaction per
  event, idempotency by `event_id`, out-of-order protection by `sequence_no`, and queues derived
  from data, never counted. Proven with real parallel HTTP requests and a 400-request burst.
- **Deterministic scheduling:** a documented scoring formula with starvation protection, minimum
  and maximum green and hysteresis. Every decision is audited with its reason and scores.
- **Emergency and manual arbitration:** emergency preemption (oldest first) skips minimum green
  but never the clearance. Manual override has an expiry. A fault always wins.
- **Crash recovery:** before accepting any request, every junction abandons unconfirmed
  commands, forgets its unconfirmed state and descends conservatively with fresh holds. Verified
  by unit, property and integration tests and three real kill drills.
- **Append-only audit log:** every decision with its actor and reason. The database itself
  rejects `UPDATE`, `DELETE` and `TRUNCATE`.
- **Operator console:**
  - an animated live intersection showing desired vs actual signals;
  - controls for traffic, emergencies, manual override and the simulated PLC (ACK/NACK/offline);
  - a **1-click concurrent stress test** with an automatic verdict;
  - a filterable audit history.

## System overview

```mermaid
flowchart TB
    subgraph Clients
        UI["Operator console<br/>(Next.js, polling)"]
        DEV["Floor sensors / scripts<br/>(telemetry)"]
        SW["Swagger UI / Postman"]
    end

    subgraph Backend["Backend (Express 5, modular monolith)"]
        API["api/<br/>routes · Zod validation · errors"]
        APP["application/<br/>use cases · JunctionControlService"]
        EXE["Per-junction serial executor<br/>(one task at a time per junction)"]
        DOM["domain/ (pure)<br/>state machine · safety kernel ·<br/>scheduler · arbitration"]
        TIM["Timers + maintenance sweep<br/>(only enqueue TICKs)"]
        SIM["Simulated PLC controllers"]
    end

    DB[("PostgreSQL 17<br/>state · outbox · telemetry ·<br/>append-only audit")]

    UI -- intents --> API
    DEV -- events --> API
    SW --> API
    API --> APP --> EXE --> DOM
    EXE -- "one transaction:<br/>state + command + audit" --> DB
    APP -- "dispatch<br/>after commit" --> SIM
    SIM -- "ACK / NACK / OFFLINE" --> API
    TIM -.-> EXE
```

Every input that can change a junction goes through the same path: telemetry, operator
commands, controller feedback, timer ticks and crash recovery. It runs on the junction's serial
executor, then the pure domain decides, then one database transaction commits the state, the
outbox command and the audit records together, and only then is the command sent.

## Technology stack

| Area | Technology |
|---|---|
| Runtime | Node.js 24 LTS (24.20.0, pinned in `.nvmrc` and the Docker images) |
| Backend | Express 5, TypeScript 6 (strict), Zod 4, Pino, Helmet |
| Persistence | PostgreSQL 17, Prisma 7 with the `pg` driver adapter |
| API docs | OpenAPI 3.1 generated from the Zod validation schemas, Swagger UI |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, shadcn/ui-style components on Radix, TanStack Query, Framer Motion (`motion`), React Hook Form + Zod, Lucide icons |
| Testing | Vitest, fast-check (property tests), Supertest, Testing Library + jsdom, V8 coverage |
| Tooling | ESLint, Prettier, Docker, Docker Compose, exactly pinned dependencies with lockfiles |

## Repository layout

```text
factory-traffic-interlock/
├── backend/
│   ├── src/
│   │   ├── api/            routes, validators (Zod), serializers, middleware
│   │   ├── application/    use cases, ports, JunctionControlService, application errors
│   │   ├── domain/         pure and deterministic: junction/, safety/ (kernel, graph),
│   │   │                   control/ (state machine, planner), scheduling/ (scheduler,
│   │   │                   arbitration), telemetry/ (vehicle presence)
│   │   ├── infrastructure/ Prisma repositories, per-junction executor, timers + maintenance
│   │   │                   sweep, simulated controller, clock, ids, logging
│   │   ├── documentation/  OpenAPI document builder
│   │   ├── config/         validated environment
│   │   ├── composition-root.ts, app.ts, server.ts
│   │   └── generated/      Prisma client (generated, not committed)
│   ├── prisma/             schema, migrations, seed
│   ├── scripts/            OpenAPI export, test-database reset, state-machine simulation,
│   │                       telemetry burst
│   └── tests/              unit/, property/, integration/, concurrency/, architecture/
├── frontend/
│   ├── src/app/            routes: /, /junctions/[id] (live view + controls),
│   │                       /junctions/[id]/history
│   ├── src/components/     console/ (shell, switcher, create form), junction/ (intersection,
│   │                       banners, scheduling), controls/ (traffic, operator, controller,
│   │                       stress test), history/ (filters, table), ui/ (primitives)
│   ├── src/lib/            api/ (typed client, Zod contract mirror, queries), stress test,
│   │                       audit event catalogue, server clock, console storage
│   └── tests/              unit and component tests, contract test against openapi.json
├── docker/postgres/        database initialisation (creates the test database)
├── docs/                   requirements traceability, engineering decisions,
│                           api/ (openapi.json, README)
└── compose.yaml
```

## Getting started

### Prerequisites

- Docker Desktop with Docker Compose v2, running.
- Node.js 24.20.0 and npm, only for running the apps outside Docker.

### Quick start (Docker)

```powershell
docker compose up --build
```

| Service | URL |
|---|---|
| Operator console | http://localhost:3000 |
| API documentation (Swagger UI) | http://localhost:4000/api-docs |
| OpenAPI document (JSON) | http://localhost:4000/api-docs.json |
| Backend health (includes the database) | http://localhost:4000/api/health |
| Simulated signal controller (per junction) | http://localhost:4000/api/controller/simulator/JUNCTION_A |
| PostgreSQL | `127.0.0.1:5432` (user `factory`, database `factory_traffic`) |

**Startup order:**
1. `postgres` (healthy);
2. `migrate`, a one-shot service: applies migrations, runs the seed, then exits 0;
3. `backend` (healthy). It runs crash recovery first, then accepts traffic;
4. `frontend`.

The seed creates **Junction A** (`JUNCTION_A`) if it doesn't exist; running
`docker compose up` again changes nothing.

No `.env` file is required: `compose.yaml` contains development-only defaults. To change ports
or credentials, copy `.env.example` to `.env` and edit it. If a local PostgreSQL installation
already uses port 5432, set `POSTGRES_HOST_PORT=5433`.

**Migrations.** They live in `backend/prisma/migrations/` and are applied with
`prisma migrate deploy`, which only applies pending migrations and never drops data.
`docker compose logs migrate` shows what was applied.

**Stop and clean up:**

```powershell
docker compose stop    # stop containers, keep everything
docker compose down    # remove containers, KEEP the database volume
```

`docker compose down -v` deletes the database volume and all data. Use it only to wipe the
database on purpose.

## Evaluate in 5 minutes

After `docker compose up --build`, open the console at <http://localhost:3000>. It opens
Junction A. To keep A clean, create a junction of your own with **New junction**.

1. **Live view.** The crossroads shows, per approach, the colour the controller *confirmed*
   (lamps) and the colour *commanded* (small marker). Below it you'll find the mode, controller,
   pending command, queues and the scheduler's scores.
2. **Traffic** (Controls → Traffic). Add a few trucks from North: they queue, and the scheduler
   gives North–South green after the all-red confirmation. Add trucks from East and watch it
   switch through yellow (5 s) and all-red (2 s).
3. **Emergency.** Click **Emergency vehicle arrives** from East. Emergency mode preempts the
   green, skipping minimum green but never the clearance. Now click **Hold North–South green**:
   the backend refuses it (`EMERGENCY_ACTIVE`) and the console says why.
4. **Play the PLC** (Controls → Controller).
   1. Switch to **Manual acknowledge**, wait for a pending command and click **ACK**.
   2. Next time, click **NACK** (or **Go offline**). The junction goes DEGRADED, the lamps turn
      to "?" and the signals descend to all-red.
   3. Switch back to **Auto-acknowledge**, then click **Reset fault**.
5. **Concurrent stress test.** One click fires 5 requests at the same instant: truck,
   emergency, manual override, a duplicate event and a forklift. Read the per-request results
   and the verdict: duplicate counted once, queue +3, emergency wins, no conflicting greens.
   Then click **Clean up**.
6. **Audit history** (tab). Filter by **Event type → Fault detected**, or by mode or direction.
   Expand a row for its full details.
7. **Crash recovery.** Run `docker compose kill backend`, then `docker compose start backend`.
   During the outage the console marks its data "out of date". On restart, every junction
   forgets its unconfirmed state, re-confirms the signals through yellow and all-red with fresh
   holds, and resumes. The history shows `RECOVERY_STARTED`.

Everything is also available through Swagger UI and the curl walkthrough in
[`docs/api/README.md`](docs/api/README.md).

## Database design (ERD)

PostgreSQL 17, managed by Prisma migrations
(`backend/prisma/schema.prisma`, `backend/prisma/migrations/`).

```mermaid
erDiagram
    junctions ||--|| junction_states : "has current state"
    junctions ||--o{ vehicles : "has waiting / cleared vehicles"
    junctions ||--o{ telemetry_events : "receives (append-only)"
    junctions ||--o{ controller_commands : "issues (outbox)"
    junctions ||--o{ operator_commands : "receives (append-only)"
    junctions |o--o{ audit_logs : "is described by (append-only)"

    junctions {
        varchar id PK "e.g. JUNCTION_A, pattern A-Z 0-9 _ -"
        varchar name
        int yellow_ms "5000-30000"
        int all_red_ms "2000-30000"
        int min_green_ms "5000-120000"
        int max_green_ms "at least min_green_ms, at most 600000"
        timestamptz created_at
        timestamptz updated_at
    }

    junction_states {
        varchar junction_id PK, FK
        enum mode "AUTOMATIC, MANUAL, EMERGENCY, DEGRADED"
        enum desired_aspect "commanded aspect"
        timestamptz desired_since
        enum actual_aspect "confirmed aspect or UNKNOWN"
        timestamptz actual_since "set when confirmed"
        enum controller_status "UNKNOWN, ONLINE, OFFLINE"
        enum sync_status "IN_SYNC, AWAITING_CONFIRMATION, DIVERGED, UNKNOWN"
        varchar fault_reason
        enum goal_aspect "ALL_RED, NS_GREEN, EW_GREEN"
        enum goal_source "SCHEDULER, EMERGENCY, MANUAL, RECOVERY, FAIL_SAFE, ..."
        timestamptz goal_since
        enum_array possible_aspects "what the signals might show after a fault or restart"
        enum emergency_axis "NS, EW or null"
        enum manual_axis "NS, EW or null"
        timestamptz manual_expires_at
        varchar manual_command_id
        varchar manual_operator_id
        int revision "optimistic concurrency"
        timestamptz updated_at
    }

    vehicles {
        varchar junction_id PK, FK
        varchar vehicle_id PK
        enum vehicle_type "EMERGENCY, TRUCK, FORKLIFT, EMPLOYEE_VEHICLE"
        enum direction "NORTH, SOUTH, EAST, WEST"
        enum status "ACTIVE (queued) or CLEARED"
        bigint last_sequence_no "out-of-order guard"
        timestamptz arrived_at "wait-time basis"
        timestamptz cleared_at
        varchar last_event_id
        timestamptz updated_at
    }

    telemetry_events {
        varchar event_id PK "idempotency key"
        varchar junction_id FK
        varchar vehicle_id
        enum event_type "VEHICLE_ARRIVED, VEHICLE_CLEARED"
        enum vehicle_type
        enum direction
        bigint sequence_no
        timestamptz device_timestamp
        timestamptz received_at
        char payload_hash "SHA-256, detects a reused event_id"
        enum outcome "stored result, replayed for duplicates"
        jsonb outcome_details
    }

    controller_commands {
        varchar command_id PK
        varchar junction_id FK "at most one PENDING per junction"
        enum from_aspect
        enum target_aspect
        enum status "PENDING, CONFIRMED, NACKED, TIMED_OUT, ABANDONED, FAULTED"
        timestamptz issued_at
        timestamptz ack_deadline "issued_at + 3 s"
        timestamptz resolved_at
        timestamptz dispatched_at "outbox: null until sent"
        int dispatch_attempts
    }

    operator_commands {
        varchar command_id PK "idempotency key"
        varchar junction_id FK
        enum type "MANUAL_GREEN_REQUEST, RETURN_TO_AUTOMATIC"
        varchar operator_id
        char payload_hash
        jsonb result "stored outcome, incl. 409 refusals"
        timestamptz received_at
    }

    audit_logs {
        bigint id PK "keyset pagination cursor"
        varchar junction_id FK "nullable"
        varchar event_type "e.g. GOAL_CHANGED, FAULT_DETECTED"
        varchar actor "telemetry, scheduler, operator:id, controller, timer, recovery"
        enum direction
        enum mode
        jsonb details "reason, scores, ids"
        varchar request_id
        timestamptz occurred_at
    }
```

| Table | Role |
|---|---|
| `junctions` | Configuration of each junction (timing). Created through the API or the seed. |
| `junction_states` | The live control state: desired vs actual, goal, mode, controller and sync status, emergency and manual override, and the `revision` used for optimistic concurrency. Written in the same transaction as every decision. |
| `vehicles` | Vehicle presence per junction. **Queues are `COUNT(*)` of `ACTIVE` rows per direction**, so they can't drift or go negative. `last_sequence_no` rejects out-of-order events. |
| `telemetry_events` | Every telemetry event with its stored outcome. `event_id` is the primary key, which gives idempotency across restarts; `payload_hash` detects a reused id with different content. |
| `controller_commands` | The **transactional outbox** of signal commands, and their lifecycle from PENDING to confirmed, NACKed, timed out or abandoned. |
| `operator_commands` | Operator intents and their stored results (idempotent by `command_id`). |
| `audit_logs` | Every decision and fact, with actor and reason. The history API filters it by type, direction, mode and time, and pages it by `id`. |

**Integrity enforced by the database itself** (the application validates first; the database is
the last line of defence):
- **Append-only tables:** triggers reject `UPDATE`, `DELETE` and `TRUNCATE` on `audit_logs`,
  `telemetry_events` and `operator_commands`. Foreign keys use `ON DELETE RESTRICT`.
- **One unconfirmed command per junction:** a partial unique index on `controller_commands`
  where `status = 'PENDING'`.
- **CHECK constraints** mirror the safety rules:
  - timing ranges (yellow ≥ 5 s, all-red ≥ 2 s, max green ≥ min green);
  - the id formats;
  - a goal is never a yellow;
  - a confirmed actual aspect has a confirmation time;
  - PENDING ⇔ `resolved_at` is null, and `ack_deadline > issued_at`;
  - MANUAL mode needs a manual axis, and EMERGENCY mode needs an emergency axis;
  - an ACTIVE vehicle has an arrival time;
  - JSON columns are objects.
- **Indexes** match the access paths: the queue (`junction, status, direction, arrived_at`), the
  history filters (`junction, event_type, id DESC`, `junction, occurred_at`), and pending
  commands for the maintenance sweep.

---

## 1. Architecture & Concurrency Strategy

### 1.1 Domain separation (modular monolith)

The backend is one deployable service split into four layers with enforced boundaries:

| Layer | Folder | Responsibility | May not |
|---|---|---|---|
| Transport | `api/` | Routes, Zod validation, serialisation, the error envelope, Swagger | contain business logic |
| Application | `application/` | Use cases, ports, transactions, the per-junction executor, after-commit dispatch | make safety decisions itself |
| Domain | `domain/` | Pure, deterministic TypeScript: the state machine, **safety kernel**, transition graph, planner, scheduler, arbitration, vehicle presence | import Express, Prisma, HTTP, logging, or read the clock, generate random values or start timers |
| Infrastructure | `infrastructure/` | Prisma repositories, the executor, timers, the maintenance sweep, the simulated controller, clock, ids, logging | be imported by the domain |

ESLint rules and an architecture test (`tests/architecture/domain-boundaries.test.ts`) enforce
the boundaries and the domain's determinism. A guard test proves the rules really fire. The
composition root (`backend/src/composition-root.ts`) wires the layers together. The junction id
is always a parameter: `JUNCTION_A` appears only in the seed, which an architecture test checks.

Command sources (scheduler, emergency, manual, recovery) only ever set a **goal**. The path from
the current confirmed state to the goal is planned step by step, and every step is authorised by
the same safety kernel. No source can bypass a clearance.

### 1.2 Race-condition prevention

Telemetry can arrive milliseconds apart, duplicated, out of order, or for the same vehicle at
once. Operator commands, controller ACKs and timer ticks can race each other. **Five layers of
protection** keep the data correct:

1. **Per-junction serial executor.** Every write for a junction runs through
   `JunctionExecutor.run(junctionId, task)`: telemetry, commands, ACKs, timer ticks, the
   simulator and recovery. It's a FIFO promise chain per junction. Tasks for one junction never
   overlap, while different junctions run in parallel. Idle chains are removed. A junction with
   1,000 queued tasks answers 503 `SERVICE_BUSY` instead of growing without bound.
2. **One transaction per input.** Inside the task, the event, the vehicle row, the junction
   state (checked against `revision`), the outbox command and the audit entries are written in
   **one** database transaction. They commit together or not at all. State is re-read inside
   the transaction, never cached between requests.
3. **Database uniqueness as a backstop.** `event_id` and `command_id` are primary keys, and so
   is `(junction_id, vehicle_id)`. If two requests with the same id race, the loser's insert
   fails. It then reloads the winner's stored outcome and answers `duplicate: true`, or 409 if
   the payload differs.
4. **Optimistic guards.** A vehicle row is only updated if its sequence number is still the one
   that was read, and a junction state only if its `revision` is unchanged. In a deliberate
   mutation test with the executor bypassed, racing writes were refused with errors instead of
   silently corrupting state.
5. **Derived queues.** Queue length is a `COUNT` of active vehicles, never an incremented or
   decremented counter, so it can't drift or go negative.

**Commit first, then act (transactional outbox).** The state machine's decision is committed
before anything leaves the process. Only after commit is the command dispatched to the
controller and the timers armed. A 1 s maintenance sweep re-sends committed but undispatched
commands and ticks junctions whose ACK deadline has passed. So a crash between commit and
dispatch loses nothing. **Timers only enqueue work:** a timer queues a TICK for its junction,
and the state machine re-derives what is due from stored deadlines. A stale or duplicate tick is
harmless. Background work runs at most 3 junctions at a time, so live requests always keep pool
connections.

**Idempotency and ordering:**
- A resent `event_id` returns the stored outcome with `duplicate: true`. A reused `event_id`
  with a different payload returns 409 `EVENT_ID_CONFLICT`. Both hold across restarts.
- Sequence numbers are tracked per vehicle per junction. An event that isn't newer is
  `IGNORED_STALE`.
- A clearance that arrives before its arrival leaves a marker, so the late arrival is ignored
  and no phantom vehicle is queued.

**Proven with real parallel HTTP requests** (`tests/concurrency/`):
- 10 identical events → 1 applied and 9 duplicates;
- 10 conflicting payloads sharing one `event_id` → 1 applied and 9 × 409;
- 50 simultaneous arrivals → all counted;
- shuffled arrivals and clearances → an empty queue;
- 20 out-of-order events → the highest sequence wins;
- two junctions under load → independent;
- simultaneous operator commands → exactly one applied;
- an ACK racing the ACK timeout → exactly one outcome;
- telemetry bursts that trigger scheduler re-evaluations → only legal transitions.

**Load check** (a server on the test database):

| Run | Result |
|---|---|
| 200 vehicles on one junction, every event sent twice (400 parallel requests per phase) | arrivals 7.1 s, clearances 10.6 s; 200 applied + 200 duplicates each; queue 200 → 0 |
| 3 junctions at once, 60 vehicles each (360 simultaneous requests per phase) | 4.3–5.1 s per phase per junction; all checks passed; junctions independent |
| Hard kill during a 300-vehicle burst | 114 events committed before the kill; after restart, 114 active vehicles, no duplicates, no half-written event; recovery ran before the first request |

Throughput for a single junction is roughly 60–80 events per second, because its events are
processed one at a time on purpose; separate junctions run in parallel. About 1,200
simultaneous *new* connections from one host saw some refused at the TCP level. Those requests
never reached the application, so no state was affected.

**Scope: a single backend instance.** The executor is in-process. Running several replicas
would need per-junction leadership, such as PostgreSQL advisory locks or junction partitioning.
The database constraints would still prevent duplicates, but not interleaving.

### 1.3 Operator console architecture (`frontend/`)

The console submits **intents only**, through the same public API, and never decides anything:
every safety rule stays in the backend.
- **Typed API client.** The browser calls `NEXT_PUBLIC_API_BASE_URL` directly (CORS allows the
  console's origin). One `apiFetch` validates every response with Zod schemas that mirror
  `docs/api/openapi.json`, and a test compares the mirror field by field. Failures are typed:
  `http` (with the backend's code and request id), `unreachable` or `contract`.
- **Live data by polling** (TanStack Query):
  - the selected junction every 1 s, or every 250 ms while the operator acknowledges commands
    by hand;
  - the junction list and health every 5 s;
  - the first page of history every 3 s.

  Polling pauses in hidden tabs.
- **Live intersection.** An animated SVG crossroads with Framer Motion. The lamps show the
  **confirmed** colour, and a marker shows the **commanded** colour, ringed while unconfirmed.
  An UNKNOWN state is drawn as "?", never as a colour. Also shown:
  - queued vehicles as chips, with emergency vehicles outlined in red;
  - a moving outline while a command awaits its ACK, with a countdown to the deadline;
  - banners for fail-safe (with the reason), emergency and manual override;
  - a scheduling panel.

  All countdowns use the backend's clock.
- **Controls:** Traffic, Operator, Controller (simulated PLC) and a **1-click concurrent stress
  test**. The stress test fires five requests in the same instant (truck, emergency, manual
  override, a duplicate event, forklift), shows each response, watches the junction for 10 s,
  and checks that:
  - the duplicate counted once and the queue grew by exactly 3;
  - the emergency won in either processing order, and the junction serves it;
  - no conflicting greens or illegal transitions were seen.
- **Audit history tab:**
  - server-side filters (25 event types grouped, direction, mode, time range) kept in the URL;
  - a plain-word summary per entry, expandable to the full details;
  - keyset paging.
- **Honest under failure.** If the backend is unreachable, a banner says so and retries. The last
  values stay visible but are faded and marked "out of date", so a stale "Online / In sync" is
  never mistaken for the current state.

## 2. Scheduling & State Machine

### 2.1 Signal model

NORTH + SOUTH form the **NS axis**, and EAST + WEST the **EW axis**. A junction shows exactly
one of five aspects: `ALL_RED`, `NS_GREEN`, `NS_YELLOW`, `EW_GREEN`, `EW_YELLOW`. Conflicting
greens can't even be represented, and at most one axis is ever non-red.

### 2.2 Transition rules

The only transitions that can be commanded:

```text
          ┌──────────────► NS_GREEN ──► NS_YELLOW ──┐
ALL_RED ──┤                                          ├──► ALL_RED
          └──────────────► EW_GREEN ──► EW_YELLOW ──┘
UNKNOWN ──► ALL_RED, or the yellow of an axis that may be active (fail-safe descent)
```

GREEN→GREEN, GREEN→ALL_RED (skipping yellow) and YELLOW→GREEN are impossible.

**Safety kernel.** Every command, whether automatic, emergency, manual, recovery or fail-safe,
is one step authorised by `authorize(state, target, now)` against the **confirmed** actual
state. It refuses:
- a second command while one is unconfirmed;
- any command to an OFFLINE controller;
- a green while the junction is DEGRADED, the actual state is UNKNOWN, or the controller isn't
  confirmed ONLINE;
- any edge outside the graph;
- any step before the clearance has elapsed: yellow is held at least `yellow_ms` (≥ 5 s) and
  all-red at least `all_red_ms` (≥ 2 s), **both counted from the controller's ACK**, not from
  when the command was sent.

Minimum and maximum green are scheduling policy, not interlocks.

**State machine.** A pure reducer: `(state, event, {now, ids}) → {state, effects}`.

| Events | Effects |
|---|---|
| goal requests, time ticks, controller ACK/NACK (optionally with reported signals), ONLINE/OFFLINE, fault reset, emergency updates, manual green / return to automatic, recovery after a restart | issue a command, schedule a wake-up, record an audit fact |

**Fail-safe:**
- An ACK timeout (3 s), a NACK, OFFLINE, or a conflicting or mismatching report makes the
  junction **DEGRADED**.
- The actual state becomes UNKNOWN, and the junction descends to ALL_RED through the yellow of
  any axis that might be active.
- Greens are refused until an operator resets the fault. The reset is accepted only when the
  controller is ONLINE, ALL_RED is confirmed and nothing is pending.

### 2.3 Scoring formula

The scheduler is a pure function of the junction state, the waiting vehicles and the time. It
only chooses the **goal** (ALL_RED, NS_GREEN or EW_GREEN); the state machine and kernel decide
when and how the signals actually change, so scheduling can never shorten a clearance.

```text
points(vehicle) = 10 + priority(type) + min(wait_s, 300)
priority:  TRUCK 30 · FORKLIFT 20 · EMPLOYEE_VEHICLE 10
           (EMERGENCY vehicles are not scored: they preempt through EMERGENCY mode, see 2.5)
wait_s:    whole seconds since the server received the arrival
score(axis)   = Σ points of the vehicles waiting on that axis (NS = NORTH+SOUTH, EW = EAST+WEST)
starved(axis) = its oldest vehicle has waited ≥ 45 s
```

### 2.4 Decision rules

The scheduler acts only in AUTOMATIC mode and when the junction is settled: nothing is
pending, and the confirmed state equals the goal.

| Situation | Decision |
|---|---|
| ALL_RED, no demand | Rest in ALL_RED |
| ALL_RED, demand | Green for the best axis: starved first, then higher score, then longer-waiting oldest vehicle, then NS |
| Green, other axis empty | Hold (rest in the current green) |
| Green for less than MIN_GREEN (10 s) | Hold; re-check at 10 s |
| Other axis starved · green ≥ MAX_GREEN (60 s) · current axis empty · score(other) ≥ score(current) + 20 | Switch: yellow ≥ 5 s → all-red ≥ 2 s → other green |
| Otherwise | Hold; re-check every 1 s (scores grow with waiting time) |

Re-evaluation is event-driven: after every input, in the same transaction. A timer wakes the
junction only for the next re-check, so nothing polls or sleeps.

**Worked example.**
1. EW is green with one forklift (30 points). Three trucks arrive on NS (3 × 40 = 120 points).
2. The 20-point margin is met, but EW has only been green for 6 s, so it holds.
3. At 10 s the rule fires with reason `SCORE_ADVANTAGE`; the audit entry records both scores
   and the elapsed green.
4. The kernel runs EW_YELLOW (5 s) → ALL_RED (2 s) → NS_GREEN.

**Guarantees,** checked by property tests over the real state machine and scheduler with random
and rush-hour traffic:
- no vehicle waits longer than about 54.6 s (starvation 45 s + 1 s re-check + 7 s clearance +
  confirmations);
- no switch away from a green before MIN_GREEN;
- decisions are deterministic.

Every decision is audited with its reason: `INITIAL_DEMAND`, `SCORE_ADVANTAGE`, `STARVATION`,
`MAX_GREEN` or `CURRENT_AXIS_EMPTY`.

### 2.5 Emergency and manual arbitration

Both are modes of the same state machine and only set the goal, so the kernel still enforces
every yellow and all-red. The processing order per input is: event → emergency arbitration →
scheduler.

| Situation | Behaviour |
|---|---|
| EMERGENCY vehicle waiting | Mode EMERGENCY. Goal = green for the axis of the **oldest** waiting emergency (FIFO). Minimum green is ignored; clearance never is. A transition already under way is redirected, never interrupted. |
| Last emergency cleared | A still-valid manual override resumes (MANUAL), otherwise AUTOMATIC |
| Emergency while DEGRADED | Recorded (`EMERGENCY_DURING_FAULT`); no green. Served first after the fault reset. |
| `MANUAL_GREEN_REQUEST` | Mode MANUAL, goal = that axis's green, expiry 10–900 s (default 120). The same axis again refreshes the expiry. Refused with 409 `EMERGENCY_ACTIVE`, `JUNCTION_DEGRADED` or `MANUAL_TRANSITION_IN_PROGRESS`. |
| Manual expiry | Back to AUTOMATIC. The expiry keeps running during an emergency. |
| `RETURN_TO_AUTOMATIC` | MANUAL → AUTOMATIC; AUTOMATIC → no change; EMERGENCY → cancels the suspended override; DEGRADED → fault reset (409 `RECOVERY_PRECONDITIONS_NOT_MET` until the preconditions hold) |
| Fault while MANUAL | The override is cancelled; the operator re-requests it after the reset |

Operator commands are idempotent by `command_id` and audited with actor `operator:<id>`. As
defence in depth, the state machine itself refuses any goal that contradicts the emergency axis
or the manual override, whoever asks. This was added after a property test found the gap.

**Verification.**
- Unit tests cover every edge and every denial at its exact boundary.
- fast-check property tests run thousands of random sequences of goals, clock jumps, correct,
  late, forged or conflicting controller feedback, outages, restarts and resets, and check every
  safety invariant after every event. The safety suite passes at 10,000 runs.
- Mutation checks confirmed the tests fail when a hold is shortened, a forbidden edge is added,
  or the fail-safe or emergency guard is removed.
- `npm run simulate` prints timed traces.

## 3. Crash Recovery Protocol

### 3.1 How state persists

Everything that matters is in PostgreSQL, written **in the same transaction as the decision that
produced it**:
- junction mode, goal, desired and confirmed actual aspect with its confirmation time;
- the pending command and its deadline, plus the outbox flag (`dispatched_at`);
- possible aspects, emergency axis, manual override and its expiry;
- vehicle presence (queues), and telemetry and operator-command de-duplication;
- the append-only audit log.

Timers, the executor and the simulator are in memory only, and are rebuilt on startup.

### 3.2 The recovery rule: nothing unconfirmed is trusted

On startup, **before the HTTP server accepts a single request**, every junction receives a
`RECOVERY_STARTED` event:

1. **Abandon** the command that was pending at the crash (`ABANDONED`, reason `RESTART`). It may
   or may not have executed, so it is never confirmed after the fact; a late ACK for it is
   ignored and audited.
2. **Forget the actual state.** It becomes UNKNOWN, but the junction remembers every aspect the
   signals *might* be showing: the last confirmed aspect plus the abandoned command's target.
   The controller is UNKNOWN until it answers again, and greens require a confirmed ONLINE
   controller.
3. **Expire** any manual override whose time ran out during the outage.
4. **Descend conservatively** through the normal planner and safety kernel, never a special
   path. An axis that might be green or yellow is cleared through its own **YELLOW**, then
   **ALL_RED**. Every hold restarts from the **fresh** confirmation; time before the crash is
   never counted.
5. **Resume the persisted mode and goal.** AUTOMATIC lets the scheduler continue, MANUAL resumes
   if not expired, EMERGENCY serves the waiting emergency, and DEGRADED stays degraded: a fault
   needs an operator reset even across restarts.

Any failure during recovery is an ordinary fault, handled with DEGRADED and the fail-safe
descent. If recovery cannot run at all (database unreachable), the process exits and Docker
restarts it. No traffic is ever served in an unknown state.

### 3.3 Mid-transition crashes

| Crash while… | Possible aspects | Recovery sequence |
|---|---|---|
| NS green confirmed, nothing pending | NS_GREEN | NS_YELLOW (5 s) → ALL_RED (2 s) → resume goal |
| NS green, NS_YELLOW sent but unconfirmed | NS_GREEN, NS_YELLOW | abandon → NS_YELLOW (5 s, fresh) → ALL_RED (2 s) → resume |
| NS yellow confirmed, ALL_RED unconfirmed | NS_YELLOW, ALL_RED | abandon → NS_YELLOW again (5 s, fresh) → ALL_RED → resume |
| ALL_RED confirmed, EW_GREEN unconfirmed | ALL_RED, EW_GREEN | abandon → EW_YELLOW (5 s) → ALL_RED (2 s) → resume |
| ALL_RED confirmed, nothing pending | ALL_RED | ALL_RED re-confirmed (2 s) → resume |
| Already DEGRADED (fail-safe descent) | as recorded | descent restarts; stays DEGRADED until an operator reset |
| Between commit and dispatch | as recorded | the outbox row is abandoned like any pending command; the sweep never sends a stale command after recovery |

### 3.4 Verification

- 10 unit tests, one per starting point.
- A `restart` action in the safety property test: after any restart, nothing unconfirmed
  survives and no green is commanded.
- Integration tests that start a second application instance on the same database.
- A mutation check: a recovery that trusts the pre-crash state fails 11 tests.
- **Three real crash drills:**
  1. A server process was hard-killed while NS_YELLOW was unconfirmed. The yellow was abandoned
     and re-issued; ALL_RED followed after 5.0 s, and the resumed EW_GREEN after 2.1 s.
  2. `docker compose kill backend` during a fail-safe descent. The descent restarted with fresh
     holds, the junction stayed DEGRADED, and the audit history was intact.
  3. A hard kill during a 300-vehicle telemetry burst. Every committed event was intact after
     the restart, none half-written or duplicated, and the queue matched the stored arrivals
     exactly.

## 4. Assumptions / Questions / Requirement Issues

Every assumption is recorded with its alternatives and reasoning in
[`docs/engineering-decisions.md`](docs/engineering-decisions.md) (ED-001 to ED-096).

### 4.1 Ambiguities and open questions

| Question in the assessment | Interpretation chosen |
|---|---|
| What does "Bay Interlock" mean? | Signal-phase interlocking at a junction: conflicting movements are never released together (ED-020). |
| Which directions may be green together? | Axis phases: NORTH+SOUTH together or EAST+WEST together. Stricter than required: a *yellow* on one axis also conflicts with the other axis (ED-001). |
| AGVs are mentioned but aren't in `vehicle_type` | A strict four-type enum (`EMERGENCY`, `TRUCK`, `FORKLIFT`, `EMPLOYEE_VEHICLE`); `AGV` is rejected with 400. |
| The scope of `sequence_no` | Per vehicle per junction (ED-010). |
| Where do `junction_id` and `direction` come from? | They are part of the telemetry payload (ED-008). |
| What does a controller ACK mean? | "Executed". Clearance holds start from the ACK, never from sending (ED-004, ED-015). |
| What does "Concurrent Stress Test" mean? | Five requests started in the same instant (truck, emergency, manual override, a duplicate event, forklift), with the outcome checked automatically. |

### 4.2 Domain and safety assumptions

- Defaults: yellow 5 s and all-red 2 s (the safety minimums, enforced by the API and by database
  CHECKs), minimum green 10 s, maximum green 60 s, starvation 45 s, ACK timeout 3 s.
- A new junction starts in AUTOMATIC mode commanding ALL_RED. Its actual state and controller
  are UNKNOWN until the controller confirms (ED-006).
- DEGRADED is left only by an operator `RETURN_TO_AUTOMATIC`. It's accepted only when the
  controller is ONLINE, ALL_RED is confirmed and nothing is pending (ED-016).
- Emergency target is the axis of the oldest waiting emergency (FIFO). Emergencies never
  override a fault (ED-013).
- Manual override lasts 10–900 s (default 120). A fault cancels it (ED-014, ED-066).
- Wait time is measured from the server's receive time. Device timestamps are stored for audit,
  and rejected if more than 60 s in the future.
- Trusted environment: no authentication. `operator_id` is an audit field, not an identity
  (ED-021).

### 4.3 Edge cases and how they are handled

| Edge case | Handling |
|---|---|
| The same event sent twice (retry, network duplicate) | Applied once; the repeat returns the stored outcome with `duplicate: true`, also after a restart |
| The same `event_id` with a different payload | 409 `EVENT_ID_CONFLICT`; nothing changes |
| Events for one vehicle out of order | Per-vehicle `sequence_no`; an older event is `IGNORED_STALE` |
| A clearance before its arrival | `CLEARED_WITHOUT_ARRIVAL` leaves a marker; the late arrival is ignored, so no phantom vehicle |
| A clearance reporting a different direction or type | Still clears the vehicle and the mismatch is audited; rejecting it would leave a phantom vehicle queued forever |
| A vehicle arriving on another approach while still active | 409 `VEHICLE_STATE_CONFLICT` |
| A duplicate, late or unknown ACK, or one for another junction | `DUPLICATE`, `IGNORED_LATE` (audited), 404 `UNKNOWN_COMMAND`, 409 `COMMAND_JUNCTION_MISMATCH` |
| An ACK racing the timeout | Exactly one outcome (tested); after the deadline the timeout wins and the ACK is ignored |
| The controller reports conflicting or different signals | Fault: DEGRADED and fail-safe descent |
| Two emergencies on different axes | The oldest is served first; the other follows after it clears |
| An emergency during a fault | Recorded and held; served first after the reset |
| A manual request during an emergency or a manual change | 409 `EMERGENCY_ACTIVE` / `MANUAL_TRANSITION_IN_PROGRESS` |
| A manual override that expires during an emergency or a crash | It expires on time; checked on every event and on recovery |
| A fault reset while still unsafe | 409 `RECOVERY_PRECONDITIONS_NOT_MET`; the audit entry (`FAULT_RESET_REJECTED`) lists the unmet preconditions |
| A crash mid-transition | See the table in §3.3 |
| A burst of more than 1,000 queued tasks on one junction | 503 `SERVICE_BUSY` instead of unbounded memory |
| The database unavailable | 503 `SERVICE_UNAVAILABLE`; health reports `database: down`; no partial writes |

### 4.4 Trade-offs

| Decision | Gained | Given up |
|---|---|---|
| In-process per-junction executor + PostgreSQL | Simple, provable serialisation; no extra infrastructure | Horizontal scaling (needs per-junction leadership) |
| Queues derived with `COUNT` | Can't drift or go negative; consistent after any crash | A count query per evaluation (indexed; fine at factory scale) |
| Strict axis model (yellow also conflicts) | Stronger safety than required | Some throughput: no overlapping phases |
| Clearance timed from the ACK, not from sending | Holds reflect what really happened on the road | Every step waits for confirmation latency |
| Fail-safe needs an operator reset | A fault is never silently forgotten | Availability: someone must acknowledge it |
| Recover before serving traffic | No request ever sees an unknown state | Startup time grows with the number of junctions |
| Polling instead of WebSockets or SSE | Simple, robust through proxies, allowed by the assessment | Up to 1 s latency in the console (250 ms when it matters) |
| Hand-written Zod mirror of the API in the console | One schema library; contract checked by a test | Must be kept in sync, which the contract test enforces |
| No authentication | Scope kept on safety and concurrency | Not production-ready without an identity layer |

### 4.5 Operator console assumptions

- Real-time updates use polling, which the assessment allows (see §1.3 for the intervals).
- The operator id is typed once, kept in the browser and written to the audit log with every
  command.
- The API has no "list waiting vehicles" endpoint, so the console remembers the vehicles *it*
  sent (in browser storage) in order to clear them; any other vehicle can be cleared by id.
- The console never pre-blocks what the backend decides. A refused request is sent, and the
  refusal is explained in plain words.
- All displayed times are computed from the backend's clock, so a wrong PC clock can't distort
  them.

## 5. Implementation Status & Next Steps

### 5.1 Completed

| Area | Status |
|---|---|
| Docker Compose stack, PostgreSQL 17, migrations service, idempotent seed of Junction A | ✅ Done |
| Junction API (create, list, snapshot), health with database readiness, Swagger UI, OpenAPI 3.1 export | ✅ Done |
| Error envelope with request ids, structured logs with secret redaction, append-only audit log | ✅ Done |
| Signal state machine, transition graph, safety kernel (pure domain; unit, property and mutation tested) | ✅ Done |
| Telemetry ingestion: idempotent, out-of-order safe, derived queues, atomic with audit | ✅ Done |
| Concurrency: per-junction executor, one transaction per input, real parallel-request tests, load and burst checks | ✅ Done |
| Controller simulation: outbox dispatch, ACK/NACK/OFFLINE/ONLINE, delayed and late handling, failure injection, ACK timeout, DEGRADED + fail-safe descent | ✅ Done |
| Deterministic scheduling: scoring, starvation, min/max green, hysteresis | ✅ Done |
| Emergency preemption and manual override with expiry; operator commands (idempotent) | ✅ Done |
| Crash recovery before serving traffic, with mid-transition handling | ✅ Done |
| Audit history API: filters, time range, keyset pagination | ✅ Done |
| Backend hardening: coverage gate, API contract guards, a documented closed set of error codes | ✅ Done |
| Console: live animated intersection (desired vs actual, queues, mode, controller) | ✅ Done |
| Console: traffic, emergency, manual override and controller controls; 1-click concurrent stress test | ✅ Done |
| Console: filterable audit history; junction switching and creation; loading, error and stale states | ✅ Done |

### 5.2 Partially implemented

No required feature is partial. These parts are deliberately limited:
- **The simulated controller** stands in for real PLCs. It models ACK, NACK, offline, latency
  and misreports, but there is no real fieldbus or PLC protocol adapter. The `SignalController`
  port is where one would plug in.
- **Simulator settings** (auto or manual acknowledge, armed failures) are kept in memory and
  reset after a restart (ED-073). Junction state itself is fully persisted.
- **End-to-end UI testing** is scripted runs in a real browser against the running stack, plus 69
  unit and component tests. There is no automated Playwright suite.
- **Manual verification records:** no requirement is marked `MANUALLY_VERIFIED`, because that is
  reserved for checks the project owner has confirmed.

### 5.3 Not implemented

- **MQTT transport** (optional in the assessment): HTTP only.
- **Authentication and roles** (ED-021).
- **Multiple backend instances:** the serialisation is in-process.
- **Rate limiting** beyond the 16 KB body limit and the per-junction task cap.
- **Pagination of `GET /api/junctions`**, and an endpoint listing waiting vehicles.
- **Server-sent events or WebSockets**: polling is used.

### 5.4 Known limitations

- A few hundred simultaneous *new* connections from one host can be refused at the TCP level
  (no application impact). Real controllers or a reverse proxy keep connections open.
- Startup recovery takes longer with many junctions: about 900 junctions took 24–48 s on a
  laptop. That is intentional, because no traffic is served in an unknown state.
- `operator_id` is self-declared.

### 5.5 Quality gates (final run)

| | Backend | Frontend |
|---|---|---|
| Type-check, lint, format, build | ✅ | ✅ |
| Tests | **443 / 443** (41 files) | **69 / 69** (10 files) |
| Coverage | 96.1 % lines, 91.2 % branches (domain 98.5–100 %) | n/a |
| `npm audit` | 0 vulnerabilities | 0 vulnerabilities |
| Clean install from the committed code | ✅ migrations, seed, health, Swagger, console; both test suites pass from a fresh `npm ci` | ✅ |

### 5.6 What I would build next

1. Authentication with operator roles, signing the audit actor.
2. Per-junction leadership (PostgreSQL advisory locks) for several backend instances.
3. Server-sent events for live updates, with polling as the fallback.
4. A Playwright suite automating the browser checks, including the stress test.
5. A real PLC adapter behind the `SignalController` port, and persisted simulator settings.
6. Metrics (command latency, fault rate, queue lengths) and alerting on DEGRADED.

## 6. AI / Tool Usage

- **Tool.** Claude Code (Anthropic, Claude Opus 5.5) was used as an engineering assistant
  throughout. It drafted the requirement analysis of the assessment PDF and the architecture and
  decision proposals, and it wrote the code, tests and documentation. It also ran the quality
  gates, Docker checks, crash drills and browser checks of the console.
- **How the work was controlled.** The project owner set the process and the rules:
  - 15 phases (0–14), each with a written plan approved before implementation;
  - every engineering decision recorded ([`docs/engineering-decisions.md`](docs/engineering-decisions.md));
  - the assistant never ran git write operations: the owner made every branch, commit, push and
    merge;
  - destructive commands needed explicit approval, and only throwaway Docker volumes were ever
    removed;
  - safety rules came first.
- **How it was validated.** Nothing was reported as passing without real command output. Each
  phase ended with a gate report:
  - type-check, lint, format, tests, build, audit and coverage thresholds;
  - property tests with thousands of random sequences;
  - mutation checks proving the safety tests fail when a rule is broken;
  - real parallel-request tests;
  - crash drills;
  - clean installs;
  - scripted browser checks.

  The owner tested selected phases by hand, such as the junction API, the console and Swagger.
- **Where the AI was wrong, and how it was caught.** All of these are recorded in the decisions
  file:
  - a property test found that the state machine accepted goals contradicting an emergency
    (ED-068);
  - unbounded background work exhausted the database pool under load (ED-064);
  - the console kept showing stale "Online / In sync" values during an outage (ED-083);
  - an animation bug left "?" on recovered signals (ED-088);
  - a manual-ACK window was too short to use (ED-091);
  - the shadcn CLI pulled in unpinned packages and a build-time font download, and was rejected
    (ED-081);
  - a documentation example used a future timestamp that the backend correctly rejected (ED-096).

  Each was found by tests, live checks or review, not assumed away.

---

## Testing strategy

| Layer | What it proves | Where |
|---|---|---|
| Unit (domain) | Every transition, denial and timing boundary; scheduler rules; arbitration; recovery from each starting point | `backend/tests/unit/` |
| Property (fast-check) | Safety invariants after every event in thousands of random sequences, including restarts; scheduling guarantees (no starvation, min green, determinism); vehicle presence | `backend/tests/property/` |
| Integration (real PostgreSQL) | API contracts, persistence, the full controller cycle with measured holds, arbitration, history filters, the immutable audit log, restart recovery | `backend/tests/integration/` |
| Concurrency (real parallel HTTP) | Idempotency, ordering, queue consistency, ACK-vs-timeout races, operator command races | `backend/tests/concurrency/` |
| Architecture | Domain isolation and determinism; intents-only API; documented error codes; no hard-coded junction; no history-editing endpoints | `backend/tests/architecture/` |
| Frontend | API client and contract mirror (checked against `openapi.json`), forms, live view, controls, stress-test verdict, history | `frontend/tests/` |

Integration tests run only against the dedicated `factory_traffic_test` database, behind a guard:
the name must end in `_test` and differ from `DATABASE_URL`, and `current_database()` is checked
on the live connection. Otherwise the run aborts before touching anything.

## Development guide

### Apps on the host, database in Docker

```powershell
docker compose up -d postgres
cd backend;  copy .env.example .env; npm ci; npm run db:deploy; npm run dev   # http://localhost:4000
cd frontend; npm ci; npm run dev                                              # http://localhost:3000
```

`backend/.env` holds `DATABASE_URL` and `TEST_DATABASE_URL`. The Prisma client is generated
automatically before `dev`, `build`, `typecheck`, `lint` and `test`.

### Quality commands (run inside `backend/` or `frontend/`)

| Command | Backend | Frontend |
|---|---|---|
| `npm run typecheck` | ✓ | ✓ (runs `next typegen` first) |
| `npm run lint` | ✓ | ✓ |
| `npm run format:check` | ✓ | ✓ |
| `npm test` | ✓ all tests (needs the test database) | ✓ unit and component tests (no backend needed) |
| `npm run test:unit` | ✓ no database needed | – |
| `npm run test:integration` | ✓ real PostgreSQL | – |
| `npm run test:coverage` | ✓ fails below 85 % lines overall or 95 % in `src/domain` | – |
| `npm run build` | ✓ | ✓ |
| `npm run openapi:export` | ✓ writes `docs/api/openapi.json` | – |
| `npm run simulate` | ✓ timed state-machine trace (no database) | – |
| `npm run telemetry:burst` | ✓ parallel duplicate/arrival/clearance burst against a running API (`-- --junction J --vehicles N --url U`) | – |

Property tests run 300 random sequences by default. For a heavier run, set `FC_NUM_RUNS` (for
example `$env:FC_NUM_RUNS=5000; npm run test:unit`). To replay a failure, set `FC_SEED`.

### Environment variables

| File | Purpose |
|---|---|
| `.env.example` (root) | Compose overrides: credentials, host ports, the frontend's API URL |
| `backend/.env.example` | Backend on the host: `DATABASE_URL`, `TEST_DATABASE_URL`, `DATABASE_POOL_MAX`, `LOG_LEVEL`, `CORS_ORIGIN`, `PORT`, … |
| `frontend/.env.example` | Frontend on the host: `NEXT_PUBLIC_API_BASE_URL` |

`NEXT_PUBLIC_API_BASE_URL` is built into the browser bundle **at build time** and must be
reachable from the browser (for example `http://localhost:4000`, not `http://backend:4000`).
After changing it, rebuild the frontend image with `docker compose build frontend`.

### Test database

`factory_traffic_test` is created automatically the first time the PostgreSQL volume is
initialised. If the volume existed before, create it once (an "already exists" error is
harmless):

```powershell
docker compose exec postgres psql -U factory -d postgres -c "CREATE DATABASE factory_traffic_test"
```

`npm run test:db:reset` (in `backend/`) empties and re-migrates the **test** database only, after
the same guard checks.

## Further documentation

| Document | Content |
|---|---|
| [`docs/api/README.md`](docs/api/README.md) | Endpoint guide, Postman import, curl walkthrough |
| [`docs/api/openapi.json`](docs/api/openapi.json) | OpenAPI 3.1 contract (generated, drift-tested) |
| [`docs/requirements.md`](docs/requirements.md) | Traceability of 122 requirements: source, implementation, tests, status |
| [`docs/engineering-decisions.md`](docs/engineering-decisions.md) | ED-001 to ED-096: each decision with its alternatives, reasons and consequences |
