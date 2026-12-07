# Engineering Decisions

Each entry records the decision, alternatives considered, reasoning, consequences and related
requirements. Entries ED-001 to ED-022 were approved by the project owner after the Phase 0
analysis (2026-12-06). Later entries record implementation-time decisions.

Source tags: **PDF** = stated in the assessment, **ENG** = engineering decision, **ASM** =
necessary assumption.

---

## A. Domain and safety model (approved in Phase 0)

### ED-001 Axis-based signal phases
- **Decision:** Two phases: NS (NORTH+SOUTH green together) and EW. Stricter than the PDF:
  at most one axis may be non-RED at any time (YELLOW also conflicts).
- **Alternatives:** One direction at a time (lower throughput, not implied by the PDF).
- **Reason:** Matches the PDF wording "NORTH+SOUTH and EAST+WEST" and standard signalling.
- **Consequences:** Conflict matrix is data, so a single-direction model is a localised change.
- **Requirements:** SAF-001.

### ED-002 Desired state is an Aspect enum
- **Decision:** `ALL_RED | NS_GREEN | NS_YELLOW | EW_GREEN | EW_YELLOW`; per-direction colours
  are derived. Conflicting desired greens are unrepresentable.
- **Requirements:** SAF-001, SAF-005.

### ED-003 Single safety kernel and transition graph
- **Decision:** Every command (automatic, emergency, manual, recovery, fail-safe) passes through
  `SafetyKernel.authorize()`. Allowed edges: `X_GREEN→X_YELLOW`, `X_YELLOW→ALL_RED` (after
  ≥ yellow_ms confirmed), `ALL_RED→X_GREEN` (after ≥ all_red_ms confirmed, controller ONLINE,
  mode ≠ DEGRADED). From UNKNOWN only `X_YELLOW` or `ALL_RED`. Forbidden: `GREEN→GREEN`,
  `GREEN→ALL_RED` (skipping yellow), `YELLOW→GREEN`. At most one in-flight command per junction.
- **Requirements:** SAF-002, SAF-003, SAF-009, SAF-010.

### ED-004 Clearance timing starts on confirmed execution
- **Decision:** Hold timers start at server receipt of the ACK. Durations are configurable only
  upwards (yellow ≥ 5000 ms, all-red ≥ 2000 ms).
- **Reason:** Receipt time ≥ real execution time, so measured holds are conservative.
- **Requirements:** SAF-002, SAF-007.

### ED-005 Operating modes and FAIL_SAFE
- **Decision:** Modes `AUTOMATIC | MANUAL | EMERGENCY | DEGRADED` (the PDF UI list).
  FAIL_SAFE is the posture inside DEGRADED: target ALL_RED reached via YELLOW (never skipped),
  greens blocked, `fault_reason` recorded.
- **Requirements:** SAF-006.

### ED-006 Initial junction state
- **Decision:** New junction: mode AUTOMATIC, desired ALL_RED, actual UNKNOWN, controller
  UNKNOWN; first command ALL_RED; greens only after ALL_RED confirmed and held.
- **Requirements:** JUN-001, SAF-009.

### ED-007 Desired vs actual synchronisation
- **Decision:** `sync_status`: `IN_SYNC`, `AWAITING_CONFIRMATION` (pending within deadline —
  expected), `DIVERGED` (NACK / timeout / mismatch / offline — always DEGRADED), `UNKNOWN`.
  A fail-safe command does not make actual RED until an ACK confirms it.
- **Requirements:** SAF-005, SAF-006.

## B. Telemetry (approved in Phase 0)

### ED-008 Payload shape
- **Decision:** `event_id, event_type, junction_id, vehicle_id, vehicle_type, direction,
  sequence_no, timestamp`. `junction_id` and `direction` are ASM (needed for routing).
  Strict 4-type enum `EMERGENCY > TRUCK > FORKLIFT > EMPLOYEE_VEHICLE`; AGV is rejected and noted
  as an open question.
- **Requirements:** TEL-002 to TEL-004, TEL-009.

### ED-009 Idempotency by event_id
- **Decision:** `event_id` primary key plus SHA-256 of the canonical payload. Same hash → 200
  `DUPLICATE` replaying the stored outcome; different hash → 409 `EVENT_ID_CONFLICT`.
- **Requirements:** TEL-006, TEL-010, TEL-011.

### ED-010 Sequence-number policy
- **Decision:** Scope per (junction_id, vehicle_id). `seq ≤ last` → 200 `IGNORED_STALE`.
  CLEARED before ARRIVED writes a tombstone so the late arrival becomes stale.
  Duplicate arrival same direction/type → `ALREADY_ACTIVE`; different → 409
  `VEHICLE_STATE_CONFLICT`. Duplicate clear → `ALREADY_CLEARED`. Clear without arrival →
  `CLEARED_WITHOUT_ARRIVAL` (tombstone, audited).
- **Alternatives:** Per-junction global sequence (rejected: drops legitimate out-of-order events
  from other vehicles).
- **Requirements:** TEL-007, TEL-012.

### ED-011 Queues are derived counts
- **Decision:** Queue length = `COUNT` of ACTIVE vehicle rows per direction; no decrementable
  counters, so queues cannot go below zero. Wait time uses server receive time; device
  timestamps > 60 s in the future are rejected.
- **Requirements:** TEL-008.

## C. Scheduling, emergency, manual (approved in Phase 0)

### ED-012 Scoring formula
- `points(v) = 10 + PRIORITY(type) + min(wait_s, 300)`, PRIORITY: TRUCK 30, FORKLIFT 20,
  EMPLOYEE_VEHICLE 10; `score(axis) = Σ points`. `starved(axis)` when oldest wait ≥ 45 s.
  Rank key: (emergency, starved, score, longest red, NS before EW).
- Decision rule: hold if other axis has no demand or elapsed < MIN_GREEN (10 s); switch if
  starved, elapsed ≥ MAX_GREEN (60 s), current axis empty, or `score(O) ≥ score(C) + 20`.
  Idle: rest in current green; initial rest in ALL_RED. Re-evaluated on every input and on a 1 s
  tick while the other axis has demand.
- **Requirements:** SCH-001 to SCH-006.

### ED-013 Emergency policy
- **Decision:** Target axis = axis of the oldest active emergency (FIFO). Bypasses min-green, never
  clearance. Never interrupts YELLOW/ALL_RED; redirects the target. In DEGRADED: recorded and
  flagged, no green. After the last emergency clears: resume MANUAL if not expired, else
  AUTOMATIC. Manual expiry keeps running during an emergency.
- **Requirements:** EMG-001 to EMG-005.

### ED-014 Manual override policy
- **Decision:** `MANUAL_GREEN_REQUEST {command_id, direction, duration_seconds 10–900 (default
  120), operator_id, reason?}` → 202. During EMERGENCY → 409 `EMERGENCY_ACTIVE`; during DEGRADED
  → 409 `JUNCTION_DEGRADED`; conflicting axis while a manual transition is in progress → 409
  `MANUAL_TRANSITION_IN_PROGRESS`; same axis → idempotent refresh. `RETURN_TO_AUTOMATIC`: MANUAL →
  AUTOMATIC; AUTOMATIC → no-op; EMERGENCY → cancels suspended override; DEGRADED → fault reset
  (ED-016) or 409 `RECOVERY_PRECONDITIONS_NOT_MET`. Commands idempotent by `command_id`.
- **Requirements:** MAN-001 to MAN-006.

## D. Controller, concurrency, recovery (approved in Phase 0)

### ED-015 ACK semantics and controller feedback
- **Decision:** ACK means executed. Ack body `{junction_id, command_id, status: ACK|NACK|OFFLINE|
  ONLINE, reported_signals?, delay_ms?, reason?}`. Timeout default 3000 ms → DEGRADED, actual
  UNKNOWN. Late ACK (`IGNORED_LATE`) and stale ACK (`IGNORED_STALE`) are audited only and never
  change actual state. Unknown command → 404; wrong junction → 409; duplicate → 200 `DUPLICATE`.
- Simulator: per-junction `AUTO_ACK` (default, latency 250 ms) or `MANUAL_ACK`, via
  `GET/PUT /api/controller/simulator/:junctionId`. The simulator feeds back through the same use
  case as the HTTP endpoint.
- **Requirements:** CTL-001 to CTL-010.

### ED-016 DEGRADED exit requires an operator
- **Decision:** Controller ONLINE + fail-safe ALL_RED confirmed + operator `RETURN_TO_AUTOMATIC`.
- **Alternatives:** Automatic recovery (rejected: industrial fault reset is a human decision).
- **Requirements:** CTL-009, SAF-006.

### ED-017 Concurrency strategy
- **Decision:** Per-junction in-process serial executor; state reloaded inside each transaction;
  optimistic `revision` check on update; DB uniqueness (event_id, (junction_id, vehicle_id),
  command_id, partial unique "one PENDING command per junction"); transactional outbox with
  dispatch after commit; timers only enqueue TICK messages that re-derive due work from persisted
  deadlines. **Single backend instance only** — multi-replica would need per-junction leadership.
- **Requirements:** CON-001 to CON-007.

### ED-018 Crash recovery
- **Decision:** On boot, before serving traffic: mark PENDING commands `ABANDONED_ON_RESTART`;
  expire overdue manual overrides; compute the most permissive possible aspect; command a
  conservative descent (YELLOW then ALL_RED) restarting every interval from fresh confirmation;
  then resume the persisted mode. Failures → DEGRADED. Simulator re-initialises from the last
  persisted actual signals.
- **Requirements:** REC-001 to REC-005.

### ED-019 Audit log is append-only
- **Decision:** No update/delete API; Postgres triggers reject UPDATE, DELETE and TRUNCATE.
  Documented as tamper-resistant, not tamper-proof or cryptographic.
- **Requirements:** AUD-003.

## E. Scope and interpretation (approved in Phase 0)

### ED-020 "Bay Interlock" interpretation
- **Decision:** Interpreted as signal-phase interlocking; no bay/dock features. Raised in README
  §4 as an open question.

### ED-021 No authentication
- **Decision:** Trusted assessment environment; `operator_id` is an audit field, not identity.

### ED-022 Junction identifiers and extra endpoint
- **Decision:** Junction primary key is a readable immutable code (`^[A-Z0-9_-]{2,32}$`, e.g.
  `JUNCTION_A`). Junction A exists only in the seed. Approved additions: simulator endpoint
  (ED-015), dev dependencies `fast-check` and `helmet`.

---

## F. Phase 1 implementation decisions

### ED-023 Node.js 24.20.0 everywhere
- **Decision:** `.nvmrc` = 24.20.0; `engines.node` = `>=24.0.0 <25.0.0`; Docker images pinned to
  `node:24.20.0-bookworm-slim` (Debian, glibc) — same release as the host.
- **Alternatives:** Alpine images (rejected: musl issues with native binaries such as Next SWC,
  Tailwind oxide, lightningcss).

### ED-024 PostgreSQL 17 (`postgres:17-bookworm`)
- **Decision:** Requested by the project owner; volume at `/var/lib/postgresql/data`.
  PostgreSQL 18 avoided (new data-directory layout, no benefit here).

### ED-025 Exact dependency pins and peer hygiene
- **Decision:** Direct dependencies pinned exactly (`--save-exact`); lockfiles committed.
- `typescript` pinned to **6.0.3**, not `latest` (7.0.2): `typescript-eslint` 8.74 and
  `eslint-config-next` 16.5 require `<6.1.0`.
- `prisma` CLI `latest` dist-tag points to **8.0.0-rc.40** (a release candidate) while
  `@prisma/client` latest is 7.10.1 → Phase 2 must pin both to **7.10.1**.
- **Frontend uses ESLint 9.39.5, backend ESLint 10.16.0.** `create-next-app` installs ESLint 10,
  but three plugins pulled in by `eslint-config-next@16.5.0` (`eslint-plugin-import` 2.32,
  `eslint-plugin-jsx-a11y` 6.10.2, `eslint-plugin-react` 7.37.5) declare peer `eslint ≤ ^9`, and
  npm silently overrode them (ERESOLVE warnings). ESLint 9.39.5 satisfies every peer range.
  Trade-off: npm marks ESLint 9 as no longer supported; it is a dev-only tool, never shipped.
  Revisit when those plugins declare ESLint 10 support.
- Tailwind pinned to 4.3.5 (Phase 0 version; scaffold proposed 4.3.3, same minor).

### ED-026 npm 12 install scripts
- **Decision:** npm 12 blocks dependency install scripts by default. esbuild's postinstall was
  blocked; esbuild works without it (binary comes from its platform optional dependency), so no
  install scripts were approved. Any future approval is recorded here.

### ED-027 Frontend build hermeticity
- **Decision:** Removed `next/font/google` (downloads fonts at build time); system font stack.
  `NEXT_PUBLIC_API_BASE_URL` is a Docker build argument (inlined at build time) and must be a
  host-reachable URL (`http://localhost:4000`), not the Compose service name.
- Frontend `typecheck` runs `next typegen` first because route types such as `LayoutProps` are
  generated into `.next/types`.

### ED-028 Compose networking and configuration
- **Decision:** All published ports bind to `127.0.0.1`. Every variable has a development-only
  default in `compose.yaml`, so `docker compose up --build` works without a `.env` file; `.env`
  (gitignored) only overrides. Health checks use `pg_isready` and Node's built-in `fetch`
  (slim images have no curl/wget). Containers run as the non-root `node` user with `init: true`.
- The frontend's generated `.gitignore` ignores `.env*`; a `!.env.example` exception was added
  because nested ignore rules override the root `.gitignore`.

### ED-029 Test database
- **Decision:** `docker/postgres/init/01-create-test-db.sql` creates `factory_traffic_test` on
  first volume initialisation. Fallback for existing volumes is documented in the README.
  From Phase 2 on, integration tests must verify the database name ends with `_test` before any
  migration, reset, truncation or cleanup, and fail immediately otherwise.

### ED-030 Prisma 7 requirements for Phase 2 (implemented in Phase 2, see ED-031 onwards)
- Matching `prisma` CLI and `@prisma/client` (7.10.1); `@prisma/adapter-pg` + `pg` driver adapter;
  `prisma.config.ts` (schema path, migrations, seed command); explicit client generation (generated
  client output inside `src/`, excluded from lint/format); explicit pool sizing; `$disconnect()`
  and pool shutdown in graceful shutdown. No Prisma 6 patterns (no `url` in `datasource` block,
  no implicit `prisma-client-js` generation on install).
- **Migration strategy with a production image that excludes dev dependencies:** a one-shot
  Compose `migrate` service built from the Dockerfile's build stage (which has the Prisma CLI)
  runs `prisma migrate deploy` and exits; `backend` depends on it with
  `condition: service_completed_successfully`. The runtime image stays lean.

---

## G. Phase 2 implementation decisions

### ED-031 Junction configuration API and storage
- **Decision:** `POST /api/junctions` body `{junction_id, name, config?}` with
  `config = {yellow_ms, all_red_ms, min_green_ms, max_green_ms}` in **milliseconds** (the domain's
  unit). Defaults 5000 / 2000 / 10000 / 60000. Ranges: yellow 5000–30000, all-red 2000–30000,
  min green 5000–120000, max green ≥ min green and ≤ 600000. Unknown keys are rejected.
- Enforced three times: Zod (HTTP, field-level 400), `validateTiming` in the domain (every
  caller, including the seed), and database CHECK constraints (any direct write).
- `junction_id` is immutable; a duplicate returns 409 `JUNCTION_ALREADY_EXISTS`. There is no
  update endpoint yet (not required by the assessment; would need its own audit and safety review).
- Junction creation writes the junction, its initial state (ED-006) and a `JUNCTION_CREATED` audit
  entry in one nested write (one transaction). No controller command is issued until Phase 5.
- **Requirements:** JUN-001, API-003.

### ED-032 Dependency changes in Phase 2
- Added (exact pins): `@prisma/client` / `@prisma/adapter-pg` / `prisma` 7.10.1, `pg` 8.23.1,
  `pino` 10.4.0, `pino-http` 11.0.0, `@asteasolutions/zod-to-openapi` 9.1.0,
  `swagger-ui-express` 5.0.1, `helmet` 8.3.0, `cors` 2.8.6; dev: `@types/pg` 8.23.1,
  `@types/cors` 2.8.19, `@types/swagger-ui-express` 4.1.8, `pino-pretty` 13.2.0.
- **Security override:** `npm audit` reported 3 high findings: `effect@3.20.0` (ReDoS,
  GHSA-7589-6fvf-x4pw), pinned exactly by `@prisma/config@7.10.1` (Prisma CLI config loader;
  dev/migrate tooling only). `package.json` `overrides` scopes `effect` to **3.22.6** (patched, same
  major) under `@prisma/config` only. Result: 0 vulnerabilities; `prisma validate`, `generate`,
  `migrate diff`, `migrate deploy` and `db seed` all verified afterwards. Remove the override
  when Prisma ships a patched `@prisma/config`.
- npm 12 still blocks install scripts (ED-026): `prisma` preinstall, `@prisma/engines`
  postinstall, `@scarf/scarf` (swagger-ui-dist analytics) and esbuild. None were approved; the
  Prisma CLI downloads its schema engine on first use. Docker sets `SCARF_ANALYTICS=false` and
  `CHECKPOINT_DISABLE=1`.

### ED-033 Junction read models
- **List** `GET /api/junctions` → `{junctions: JunctionSummary[]}` ordered by id.
- **Snapshot** `GET /api/junctions/:id` → config, mode, `desired {aspect, signals, since}`,
  `actual {aspect, signals, since}` (aspect `UNKNOWN` and signals `UNKNOWN` until a controller
  confirmation), `controller_status`, `sync_status`, `fault_reason`, `revision`, timestamps and
  `server_time`. Per-direction colours are derived from the aspect by the domain.
- Fields owned by later phases (queues, pending command, active emergency, manual expiry) are
  added in those phases rather than returned as empty placeholders.
- Junction id columns use `COLLATE "C"`, so `ORDER BY id` is byte order: deterministic and
  identical in every environment (`en_US` collation ignores `_` and gave a different order).
- **Requirements:** JUN-002, API-002, API-004.

### ED-034 Migrations, seed and Compose `migrate` service
- Prisma 7 `prisma-client` generator (ESM, `.js` import extensions) writes to
  `backend/src/generated/prisma` (gitignored, excluded from lint/format/Docker context), regenerated
  by `pre*` npm scripts (`dev`, `build`, `typecheck`, `lint`, `test`). No `postinstall` hook,
  because `npm ci --omit=dev` has no Prisma CLI.
- Migration SQL is generated offline with `prisma migrate diff --from-empty --to-schema`
  (no database touched), then hand-extended with CHECKs, collation and triggers. A
  `migrate diff` against the migrated database reports **no drift**, so future generated
  migrations will not undo the hand-written parts.
- Compose `migrate` service (build-stage image, runs as `node`) executes
  `npm run db:deploy` = `prisma migrate deploy && prisma db seed`; `backend` waits for
  `service_completed_successfully`. `migrate deploy` never drops data.
- The seed creates `JUNCTION_A` through the `CreateJunction` use case only if missing (idempotent;
  no second audit entry). It is the only code that names Junction A (ARC-005).
- Production image installs with `npm ci --omit=dev --omit=optional --ignore-scripts`: the Prisma
  CLI is an *optional peer* of `@prisma/client` and would otherwise add ~340 MB (CLI, Studio,
  PGlite, TypeScript). Backend image 802 MB → 474 MB. The build stage adds `openssl` (needed by
  the Prisma schema engine on slim images).
- **Requirements:** JUN-003, INF-001, INF-003.

### ED-035 OpenAPI generated from the validation schemas
- Zod 4 schemas (with `.meta()`) are the single source for request validation, response
  contracts (integration tests parse responses with them) and the OpenAPI 3.1 document
  (`OpenApiGeneratorV31`). Only implemented endpoints are registered.
- Served at `/api-docs.json` and `/api-docs` (Swagger UI, online validator disabled).
  `npm run openapi:export` writes `docs/api/openapi.json`; a test fails if it is stale.
- Helmet's default CSP works with Swagger UI (external scripts only); `upgrade-insecure-requests`
  is disabled because the stack runs on plain HTTP localhost. Verified in a browser
  ("Try it out" returns 200, no CSP violations).
- **Requirements:** API-009, API-010.

### ED-036 HTTP infrastructure and error envelope
- Error body `{error: {code, message, details?, request_id}}` for every error.
  Codes: `VALIDATION_ERROR` 400 (with `details[{location, path, message}]`), `INVALID_JSON` 400,
  `JUNCTION_NOT_FOUND` 404, `ROUTE_NOT_FOUND` 404 (also unsupported methods),
  `JUNCTION_ALREADY_EXISTS` 409, `PAYLOAD_TOO_LARGE` 413 (JSON limit 16 KB),
  `UNSUPPORTED_MEDIA_TYPE` 415 (non-JSON body), `SERVICE_UNAVAILABLE` 503 (database unreachable:
  Prisma P1001/P1002/P1008/P1017/P2024, translated in the repository so the API layer never
  imports Prisma), `INTERNAL_ERROR` 500 (generic message). Stack traces, SQL and driver messages
  are logged, never returned.
- Request id: a safe incoming `X-Request-Id` (`[A-Za-z0-9._:-]{1,128}`) is reused, otherwise a
  UUID; echoed in the response header, error bodies, logs and the audit entry.
- Pino JSON logs (pino-pretty in host development only), one line per request, no bodies,
  sensitive headers redacted. Helmet security headers; CORS limited to `CORS_ORIGIN`
  (default `http://localhost:3000`).
- `GET /api/health` checks the database with a 2 s timeout → 200 or 503; the Docker health check
  uses it.
- **Requirements:** API-001, API-011.

### ED-037 Test-database guard and test layout
- Vitest projects: `unit` (no database) and `integration` (real PostgreSQL).
- Before any integration test, global setup loads `backend/.env`, reads `TEST_DATABASE_URL`, and
  **aborts the run** unless the database name ends in `_test` and differs from `DATABASE_URL`. It
  then connects and requires `current_database()` to end in `_test` as well, and only then runs
  `prisma migrate deploy` (non-destructive). Verified by pointing `TEST_DATABASE_URL` at
  `factory_traffic`: the run aborted before connecting, and the dev database was untouched.
- Tests never delete data (audit triggers forbid it): every test uses unique junction ids.
- `npm run test:db:reset` is the only destructive command (DROP SCHEMA + migrate), and it passes
  the same two guard checks. Used once in Phase 2 to rebuild the test database after the
  unreleased init migration was edited (collation change).
- **Requirements:** INF-005.

### ED-038 First domain module in Phase 2
- `src/domain/junction/junction.ts` holds the vocabulary (directions, modes, aspects, statuses),
  timing limits/defaults/validation, the initial state and `signalsForAspect`. It is pure and
  covered by the domain import rule. The Phase 3 state machine and safety kernel build on it.
  (Small deviation from the Phase 2 plan, which listed no domain files: without it these rules
  would have been duplicated in the API and application layers.)

### ED-039 Logger location
- The Pino logger lives in `src/infrastructure/logging/logger.ts` (the plan said `src/shared/`):
  it is an infrastructure concern, and keeping it there lets the domain rule forbid `pino`.

---

## H. Phase 3 implementation decisions (domain engine and safety state machine)

### ED-040 Domain structure and signal vocabulary
- `src/domain/junction/`: vocabulary (`junction.ts`), axis helpers (`aspects.ts`), and the
  controller-report classifier (`reported-signals.ts`).
- `src/domain/safety/`: transition graph and safety kernel.
- `src/domain/control/`: control state, events, effects, planner and the state machine.
- Goals are restricted to `ALL_RED | NS_GREEN | EW_GREEN`; yellow is only ever a transition step.
- Reported per-direction colours are untrusted. `VALID` only if both directions of each axis
  agree, no colour is UNKNOWN, and at most one axis is non-red. Otherwise the report is
  `CONFLICT` (both axes non-red) or `INVALID` (split axis, UNKNOWN colour).
- **Requirements:** SAF-001, SAF-008.

### ED-041 Safety kernel rules
- `authorize(state, target, now)` checks, in order:
  1. `COMMAND_IN_FLIGHT`
  2. `CONTROLLER_NOT_ONLINE` (OFFLINE refuses everything)
  3. For a green target: `JUNCTION_DEGRADED`, `ACTUAL_STATE_UNKNOWN`, `CONTROLLER_NOT_ONLINE`
     (green needs a confirmed ONLINE controller)
  4. `ALREADY_IN_TARGET`
  5. `INVALID_TRANSITION`
  6. `CLEARANCE_NOT_ELAPSED`, which carries `earliestAt`
- Holds are measured from `actualSince` (ACK receipt): yellow → `yellow_ms`,
  all-red → `all_red_ms`, green → 0.
- Minimum and maximum green are **not** interlocks. They are scheduling policy (ED-012), and
  emergency may cut minimum green (ED-013); clearance is never shortened.
- A known actual aspect without a confirmation time is refused (fail closed).
- **Requirements:** SAF-002, SAF-003, SAF-007, SAF-009.

### ED-042 Goal vs. desired; one path for every command source
- `goal` is where the junction is heading, plus its source: INITIALIZATION, SCHEDULER,
  EMERGENCY, MANUAL, RECOVERY or FAIL_SAFE.
- `desiredAspect` is the last single step commanded; `actualAspect` is the last step confirmed.
- Command sources never pick signal steps. They only set the goal. The planner proposes the
  next step on the graph and the kernel authorizes it. This is why emergency, manual, retries
  and recovery cannot bypass clearance (SAF-010).
- **Requirements:** SAF-005, SAF-010.

### ED-043 Time and identifiers are injected
- The domain uses `Instant` = epoch milliseconds (number). Conversion to and from database
  timestamps happens at the infrastructure boundary (Phase 5).
- Command IDs come from a caller-supplied `nextCommandId()`. Tests use a counter
  (`cmd-1`, `cmd-2`, …), and the application will use UUIDs.
- The ACK timeout (3000 ms, ED-015) is part of `ControlPolicy`, passed in with the context.
- **Requirements:** SCH-003.

### ED-044 Sync status is derived
- `syncStatusOf(state)`:
  - pending command → `AWAITING_CONFIRMATION`
  - actual equals desired → `IN_SYNC`
  - DEGRADED → `DIVERGED`
  - otherwise (a new junction) → `UNKNOWN`
- It is computed, never set by hand, so it cannot contradict the facts. The `sync_status`
  column is written from this function when the state machine is persisted (Phase 5).
- **Requirements:** SAF-005.

### ED-045 Fault handling and fail-safe descent (refines ED-003, ED-005, ED-015, ED-018)
- **Faults:**
  - ACK timeout at or after `ackDeadline`; an ACK arriving at the deadline is late, so the
    timeout wins
  - NACK
  - controller OFFLINE
  - a report that conflicts with itself, is invalid, or doesn't match the command
- **What a fault does:**
  - mode becomes DEGRADED and `fault_reason` is set
  - actual becomes UNKNOWN, and `possibleAspects` records the last confirmed aspect, the
    pending target and any aspects the report showed
  - the pending command is dropped, with COMMAND_ABANDONED recorded on OFFLINE
  - the goal becomes ALL_RED with source FAIL_SAFE
- **NACK is treated conservatively** (actual UNKNOWN), because a rejected command may have been
  partly applied.
- **Descent from UNKNOWN:**
  - if exactly one axis may be active, go through that axis's yellow, then ALL_RED, each with
    full clearance from a fresh confirmation;
  - if both may be active (a conflicting report), go straight to ALL_RED;
  - if none may be (a new junction, which ED-006 assumes is in its power-on fail-safe), go to
    ALL_RED.
- No commands are sent while OFFLINE. Coming back ONLINE resumes the descent but never leaves
  DEGRADED (ED-016).
- **Fault reset** requires a confirmed ONLINE controller, confirmed ALL_RED and no pending
  command. Otherwise it is refused with `RECOVERY_PRECONDITIONS_NOT_MET` and the unmet
  conditions. On success: mode AUTOMATIC, goal ALL_RED with source RECOVERY. A reset when not
  degraded returns `NOT_DEGRADED` and changes nothing.
- Feedback for a command that isn't pending is recorded as `FEEDBACK_IGNORED` (reason
  `NOT_PENDING` or `LATE`) and never changes state. Telling stale feedback apart from unknown
  feedback needs command history and comes in Phase 5.
- **Requirements:** SAF-006, SAF-008, CTL-002, CTL-003, CTL-004, CTL-007, CTL-008, CTL-009
  (domain logic only).

### ED-046 Determinism enforced by lint
- For `src/domain/**`, ESLint forbids:
  - `Date.now`, `new Date(...)`, `Math.random`, `crypto.randomUUID`, `process.hrtime`;
  - `setTimeout`, `setInterval`, `setImmediate`, `queueMicrotask`, `performance`;
  - importing `randomUUID`, `randomBytes`, `randomInt` or `getRandomValues` from `node:crypto`
    or `crypto`.
- Hashing (e.g. `createHash`) is still allowed. The architecture test proves each rule with
  probe files.
- One existing architecture test was updated: it used `randomUUID` as its example of an allowed
  `node:crypto` import, and now uses `createHash`.
- The domain schedules nothing itself; it returns `SCHEDULE_WAKEUP` effects, which the
  application turns into timers that only enqueue TICKs (Phase 5).
- **Requirements:** SCH-003, SCH-004, ARC-002.

### ED-047 Phase 3 scope and verification
- Pure domain only: no migration and no API change. The new state fields (goal, pending command,
  possible aspects) are persisted when the state machine is connected to commands and ACKs in
  Phase 5.
- New dev dependency: `fast-check` **4.11.0**, exact pin (approved in ED-022). Prisma tooling
  keeps its own nested fast-check 3.x through `effect`, with no conflict. `npm audit` reports 0.
- Property tests check nine invariants after every event, plus determinism, liveness (a
  responsive controller reaches any goal) and a vacuity guard (the generator must reach fault,
  reset and both-axis paths). `FC_NUM_RUNS` and `FC_SEED` control runs and reproduce failures.
- **Mutation check** (manual, during development): each of these deliberate bugs was caught by
  the suite, then reverted.
  - holds shortened by 1 s
  - green allowed while DEGRADED
  - a GREEN→ALL_RED edge added
  - the yellow-descent rule removed

---

## I. Phase 4 implementation decisions (concurrency, telemetry, audit history)

### ED-048 Telemetry outcomes and HTTP responses
- Every processed event returns **200** with `outcome`:
  - `ARRIVAL_RECORDED`, `CLEARANCE_RECORDED`, `CLEARED_WITHOUT_ARRIVAL` (these change the queue)
  - `ALREADY_ACTIVE`, `ALREADY_CLEARED`, `IGNORED_STALE` (these don't)
- `VEHICLE_STATE_CONFLICT` is stored like any outcome, but always answered with **409**,
  including when the event is replayed.
- Validation failures (400) and unknown junctions (404) are not stored.
- The response body is fully rebuilt from the stored row, so a replay is byte-identical apart
  from `duplicate: true`. It deliberately doesn't include queue counts, which change over time;
  clients read them from the snapshot.
- **Requirements:** TEL-001, TEL-005, API-005.

### ED-049 Payload hash for idempotency
- SHA-256 over the fields in a fixed order, with the timestamp as epoch milliseconds. Key order
  and equivalent ISO spellings (`Z`, `.000Z`, `+00:00`) therefore hash the same.
- The request ID is not part of the payload.
- Stored in `telemetry_events.payload_hash`, with a CHECK that it is 64 hex characters.
- **Requirements:** TEL-006, TEL-010.

### ED-050 Clearance with a different direction or type (refines ED-010)
- The active visit is cleared anyway, keeping its original direction and type so it leaves the
  queue it was counted in. The mismatch is recorded in the audit details.
- Rejecting it would leave a phantom vehicle queued forever and distort scheduling.
- An *arrival* that conflicts while the vehicle is active is still a 409 (ED-010).
- `ALREADY_ACTIVE` and `ALREADY_CLEARED` advance the stored sequence number but keep the
  original wait-time basis.
- **Requirements:** TEL-012.

### ED-051 One transaction per event inside the executor
- The repository runs one interactive transaction per event:
  1. read the junction mode;
  2. check `event_id`;
  3. load the vehicle;
  4. apply the pure domain decision;
  5. conditionally update or insert the vehicle;
  6. insert the event;
  7. insert the audit entry.
- Isolation is READ COMMITTED. Serialization comes from the executor, backed by primary keys
  and the conditional update `WHERE last_sequence_no = <value read>`.
- A unique violation on `event_id` (a race across junctions) is resolved by reloading the
  winner's row.
- Transaction limits are `maxWait` 10 s and `timeout` 15 s. Prisma P2028 (transaction could not
  start) maps to 503.
- **Mutation check:** with the executor removed, two concurrency tests fail. With the executor
  and the conditional update both removed, the same two fail. Both reverted.
- **Requirements:** TEL-011, TEL-013, CON-001.

### ED-052 In-process per-junction executor
- A FIFO promise chain per junction. A failed task doesn't block the next. Idle lanes are
  deleted. More than 1,000 queued tasks returns 503 `SERVICE_BUSY`.
- One instance per process, created in the composition root. Every write path for a junction
  must use it: telemetry now, controller feedback, timers and operator commands later.
- Single backend instance only (ED-017). Multiple replicas would need per-junction leadership.
- Measured for a single junction: roughly 60–80 events per second, serialized by design.
- **Requirements:** CON-003, CON-004, CON-006, JUN-004.

### ED-053 Telemetry identifiers and time
- `event_id`: 1–128 characters; `vehicle_id`: 1–64 characters; both from `[A-Za-z0-9._:-]`.
  Enforced by Zod and by database CHECKs.
- `sequence_no`: an integer from 0 to 2^53−1, stored as BIGINT.
- Wait time uses the server receive time, from an injected `Clock` port (`SystemClock` in
  production). The device timestamp is stored for audit and rejected if more than 60 s in the
  future (ED-011).
- **Requirements:** TEL-003, TEL-005.

### ED-054 Audit history API
- `GET /api/junctions/:id/history`, newest first. Pagination is keyset-based: `cursor` is the
  last returned audit ID, sent as a string because IDs are BIGINT.
- `limit` is 1–200, default 50.
- Filters: `event_type` (comma-separated, up to 20), `direction`, `mode`, `from` (inclusive),
  `to` (exclusive).
- Unknown or repeated query parameters return 400. An unknown junction returns 404.
- Every processed telemetry event writes exactly one audit entry:
  - `VEHICLE_ARRIVED`
  - `VEHICLE_CLEARED`
  - `VEHICLE_CLEARED_WITHOUT_ARRIVAL`
  - `TELEMETRY_ALREADY_ACTIVE`
  - `TELEMETRY_ALREADY_CLEARED`
  - `TELEMETRY_IGNORED_STALE`
  - `TELEMETRY_REJECTED_CONFLICT`

  Each entry records actor `telemetry`, the direction, the junction mode, the request ID and the
  reason details. Duplicates are not re-audited. (This refines planning decision 5 by auditing
  every outcome, not only abnormal ones.)
- **Requirements:** AUD-001, AUD-002, AUD-005, AUD-006.

### ED-055 Schema additions (migration `20261206232614_telemetry`)
- `telemetry_events`: `event_id` primary key; append-only via the generic
  `reject_append_only_modification()` trigger function.
- `vehicles`: primary key `(junction_id, vehicle_id)`, plus index
  `(junction_id, status, direction, arrived_at)` for the queue aggregate.
- CHECKs: ID formats, sequence range, hash format, and that an ACTIVE vehicle always has
  `arrived_at`.
- Identifier columns use `COLLATE "C"`.
- Migration SQL was generated offline from the migrated test database; Prisma reports no drift.
- The snapshot gains `queues` (count, emergency count and oldest arrival per direction), and the
  list gains `queued_vehicles`. Both come from one `groupBy` query.
- **Requirements:** TEL-006, TEL-008, REC-001.

---

## J. Phase 5 implementation decisions (controller simulation and fault handling)

### ED-056 Persisted control state, commands as outbox
- Migration `20261207002042_controller` adds to `junction_states`: `goal_aspect` (CHECK:
  resting aspects only), `goal_source`, `goal_since` and `possible_aspects`. It also adds a CHECK
  that a known actual aspect has a confirmation time.
- New `controller_commands` table, holding both command history and the outbox. Each row has
  from/target aspect, status (`PENDING`, `CONFIRMED`, `NACKED`, `TIMED_OUT`, `ABANDONED` or
  `FAULTED`), issue time, deadline, resolve time and `dispatched_at`.
- A **partial unique index** allows one PENDING command per junction. Prisma ignores partial
  indexes, and `migrate diff` stays empty.
- `JunctionControlService` runs every input inside the junction executor and one transaction:
  1. load the state;
  2. run the pure reducer;
  3. save: resolve the old command, update the state where `revision` still equals the value
     read, insert the new command, write audit entries.

  After commit it dispatches new commands and arms timers.
- A dispatch failure leaves the command undispatched. A 1 s maintenance sweep re-sends commands
  that are still PENDING and undispatched after 2 s, and ticks junctions with overdue deadlines.
- `sync_status` is written from `syncStatusOf()`.
- **Requirements:** CON-005, SAF-005, REC-003.

### ED-057 Timers
- `TimerScheduler` keeps every requested wake-up instant per junction and arms one Node timer
  for the earliest. Later instants are never lost: an ACK deadline is not hidden behind a
  clearance wake-up.
- Timers are armed 1 ms after the instant. An early fire keeps the instant and re-arms.
- Firing only calls `control.tick(junctionId)`, which goes through the executor.
- `runAfter` handles delayed feedback and simulator latency.
- On startup, `start()` ticks every junction once, which issues initial ALL_RED commands and
  detects overdue deadlines, then starts the sweep. `stop()` clears everything before the pool
  closes.
- Tests use a `ManualScheduler` and a `FakeClock` (virtual time), so holds are asserted exactly.
- **Requirements:** SCH-004, SCH-006.

### ED-058 Simulated controller
- Configured per junction, in memory, reset on restart. Settings:
  - `AUTO_ACK` (default, 250 ms latency): executes the command and ACKs with the reported
    signals.
  - `MANUAL_ACK`: leaves commands unanswered for `POST /api/controller/ack`.
  - `online` switch: reports OFFLINE or ONLINE.
  - one-shot `next_response`: `ACK`, `NACK`, `NO_RESPONSE` (forces a timeout) or `MISREPORT`
    (reports a wrong but valid aspect).
- Its answers use the same `handleFeedback` path as HTTP, with audit actor `simulator`.
- Its types live in the application port `ControllerSimulator`, so the API layer never imports
  infrastructure.
- **Requirements:** ARC-004, CTL-010.

### ED-059 Controller feedback classification
- `command_id` is required for ACK and NACK.
- Unknown command → 404 `UNKNOWN_COMMAND`. Command belongs to another junction → 409
  `COMMAND_JUNCTION_MISMATCH`.
- PENDING command → applied through the state machine. If it arrives at or after the deadline,
  the timeout wins and it is reported as `IGNORED_LATE`.
- CONFIRMED + ACK, or NACKED + NACK → `DUPLICATE`, with no state change and no audit.
- TIMED_OUT → `IGNORED_LATE`; anything else → `IGNORED_STALE`. Both are audited as
  `FEEDBACK_IGNORED` and never change state.
- `delay_ms` → 202 `SCHEDULED`, applied later via the scheduler. The command is validated
  immediately.
- **Requirements:** CTL-001, CTL-005, CTL-006, CTL-008.

### ED-060 Junction start-up and creation
- `POST /api/junctions` now applies one TICK (audit actor `api`) before responding. A new
  junction therefore returns `pending_command: ALL_RED`, `sync_status: AWAITING_CONFIRMATION`
  and revision 1, and the simulator confirms the command 250 ms later.
- Existing tests were updated for this intended change: creation now writes two audit entries
  (`JUNCTION_CREATED`, `COMMAND_ISSUED`).
- No goal, green or fault-reset endpoint is added in this phase. Greens are driven by scheduling
  (Phase 6) and operator commands (Phase 7). Full cycles are tested at application level with
  virtual time.
- **Mutation check:** bypassing the executor in the control service makes both feedback
  concurrency tests fail. Reverted.
- **Requirements:** JUN-001, ED-006.

---

## K. Phase 6 implementation decisions (deterministic scheduling)

### ED-061 Scheduler implementation of ED-012
- `src/domain/scheduling/scheduler.ts` is pure: `decideGoal(state, waitingVehicles, now)`
  returns `IDLE`, `HOLD` (with an optional re-check time) or `SWITCH` (goal, reason, details).
- Points: `10 + priority + min(wait_s, 300)`, where `wait_s` is the whole seconds (floored)
  since server receipt. Starvation: oldest wait ≥ 45 s. MIN_GREEN, MAX_GREEN and the +20 margin
  apply exactly as approved; boundary cases are unit tested.
- **EMERGENCY (interim):** scored with priority 30, the highest defined value, until emergency
  preemption (ED-013) lands in Phase 7. It is never ignored.
- **"Longest red" tie-break:** for the ALL_RED choice, a tie after starvation and score goes to
  the axis whose oldest vehicle has waited longest, then NS. This stands in for "red the
  longest" without extra columns; ties only arise at start-up or after a reset.
- The scheduler acts only in AUTOMATIC mode, and only when settled: no pending command and
  actual = goal. It never changes a goal mid-transition, so a decided switch always completes
  its yellow and all-red.
- **Requirements:** SCH-001, SCH-003, SCH-005, TEL-004.

### ED-062 Where scheduling runs
- After every control event, inside the same executor task and transaction, the control
  service loads the ACTIVE vehicles, calls `decideGoal`, and on `SWITCH` applies
  `GOAL_REQUESTED` (source SCHEDULER) to the new state. That step is saved as a second step of
  the same transaction, with audit actor `scheduler` and the reason and scores in the
  `GOAL_CHANGED` details.
- `HOLD` with a re-check time becomes a `SCHEDULE_WAKEUP` effect, which arms a timer that only
  enqueues a TICK.
- Telemetry that changes a queue (`ARRIVAL_RECORDED`, `CLEARANCE_RECORDED`) schedules an
  immediate wake-up after commit. Telemetry responses never wait for the scheduler.
- The snapshot adds a `scheduling` block (per-axis count, emergency count, score, oldest wait,
  starved, plus `green_elapsed_ms`), computed by the same domain function.
- **Requirements:** SCH-001, SCH-006, CON-004, AUD-006.

### ED-063 Snapshot time from the application clock
- `server_time` and every derived wait in the snapshot use the injected `Clock`, not
  `new Date()`. A scheduling integration test caught the discrepancy: wait times computed
  against a different clock than the scheduler's. One existing test was updated to assert
  `server_time` equals the application clock.

### ED-064 Bounded background concurrency (bug found by live testing)
- Startup `tickAll()` and the maintenance sweep previously started one transaction per junction
  **all at once**. Against the test database (852 junctions, 752 never-acknowledged commands)
  this exhausted the 10-connection pool: health returned 503, and a live junction's ACK
  transaction timed out, forcing `ACK_TIMEOUT`. The bug had been latent since Phase 5, because
  the dev database has only 3 junctions.
- **Fix:** `forEachWithConcurrency(items, 3, task)`. Background work uses at most 3 connections,
  leaving the rest for live requests and ACKs.
- **Verified live:** with real timers on the same 852-junction database, health stayed 200
  during startup, and an EAST forklift got `EW_GREEN` within 3 s. Three NS trucks then waited
  out MIN_GREEN and took the green via `SCORE_ADVANTAGE` after the full 5 s yellow and 2 s
  all-red, with zero error logs.
- **Requirements:** CON-001, INF-003.

### ED-065 Phase 6 verification notes
- Property tests run the real state machine and scheduler in a discrete-event simulation with a
  responsive fake controller. Traffic is random, plus a "rush hour" pattern (continuous trucks
  on one axis, a lone low-priority vehicle on the other) so that the starvation rule is
  actually exercised. Checked:
  - wait bound ≤ 54.6 s (45 s starvation + 1 s re-check + 5 s yellow + 2 s all-red +
    confirmations + 1 s slack);
  - never switching before MIN_GREEN;
  - only allowed transitions;
  - determinism;
  - a guard that every switch reason occurs.
- These tests pass at `FC_NUM_RUNS=1000`. They run under a 120 s describe-level timeout, since
  heavy runs exceed Vitest's 5 s default.
- **Mutation check:** removing the MIN_GREEN rule makes 6 tests fail; removing the starvation
  rule makes 4 fail. Both reverted.
- Two existing tests were adjusted, with no product change: the seed test no longer asserts
  JUNCTION_A's actual aspect (any server started on the test database confirms ALL_RED), and
  the scheduling burst test has a 60 s budget.

---

## L. Phase 7 implementation decisions (emergency and manual arbitration)

### ED-066 A fault cancels manual control
- Entering DEGRADED clears any manual override (`MANUAL_OVERRIDE_ENDED`, reason FAULT). After the
  fault reset the junction returns to AUTOMATIC (or EMERGENCY if an emergency is waiting). The
  operator must deliberately re-request manual control. This case was not covered by
  ED-013/014/016; resuming manual control straight after a fault was judged less safe.

### ED-067 Arbitration as state-machine events
- New state: `emergencyAxis` and `manualOverride {axis, expiresAt, commandId, operatorId}`.
- New events:
  - `EMERGENCY_UPDATE`: from the application, whenever the oldest waiting emergency's axis
    changes;
  - `MANUAL_GREEN_REQUESTED`;
  - `RETURN_TO_AUTOMATIC_REQUESTED`.
- Manual expiry is checked at the start of every event. A `MANUAL_EXPIRY` wake-up guarantees
  an event at the deadline.
- On every input, inside the same transaction, the control service runs: the event, then
  emergency arbitration (FIFO by arrival, `oldestEmergency`), then the scheduler (AUTOMATIC
  only). Each step is saved revision-checked, with its own audit actor (`arbitration`,
  `scheduler`, `operator:<id>`).
- EMERGENCY vehicles are no longer scored by the scheduler.
- **Requirements:** EMG-001..005, MAN-002, MAN-003, MAN-005.

### ED-068 The reducer refuses goals that contradict arbitration (found by property testing)
- In EMERGENCY mode a `GOAL_REQUESTED` is accepted only for the emergency axis's green; in
  MANUAL mode only for the override's green. Anything else is refused (`EMERGENCY_ACTIVE` /
  `MANUAL_OVERRIDE_ACTIVE`), whatever source it claims.
- The extended safety property found two counterexamples. A scheduler goal, and then an
  "EMERGENCY"-sourced goal for the wrong axis, could command a green for the non-emergency axis
  during EMERGENCY. Neither path is reachable through the application, because callers already
  respect the modes. The domain now enforces it as well. The property passes at 5,000 runs.
- **Requirements:** SAF-010.

### ED-069 Operator commands
- `POST /api/junctions/:id/commands`, a discriminated union on `type`:
  - `MANUAL_GREEN_REQUEST {command_id, direction, duration_seconds 10–900 = 120, operator_id,
    reason?}`
  - `RETURN_TO_AUTOMATIC {command_id, operator_id, reason?}`
- Accepted → **202** `{outcome, mode, goal, manual_expires_at, duplicate}`. Rejected → **409**
  with the policy code.
- New `operator_commands` table (append-only), holding the payload hash and the stored result.
  It is processed inside the junction executor and the same transaction as the state change, so
  a repeat replays exactly (409s included), and a reused id with another payload gives 409
  `COMMAND_ID_CONFLICT`.
- **Requirements:** MAN-001, MAN-004, MAN-006, API-006.

### ED-070 Schema and verification (migration `20261207024357_arbitration`)
- `junction_states` gains `emergency_axis` and `manual_*`. CHECKs:
  - a manual override is all-or-nothing;
  - MANUAL mode requires an override;
  - EMERGENCY mode requires an emergency axis.
- `operator_commands` is append-only via the shared trigger function. Prisma drift is empty.
- **Tests:**
  - unit 18;
  - integration 10;
  - concurrency 2 (10 conflicting manual requests → exactly 1 applied; 10 copies of one
    command_id → applied once);
  - the safety property extended with emergency, manual and return-to-automatic events, with
    new invariants (mode consistency, no green for the non-emergency axis, no green in DEGRADED)
    and a vacuity guard that the new modes and rejections are reached.
- **Mutation check:** removing the DEGRADED guard on emergencies → 9 tests fail; removing the
  emergency goal guard → 9 fail. Both reverted.
- **Live run** (real timers, test database): a 1 s-old NS green was preempted by an EAST
  ambulance (NS_YELLOW at once, EW_GREEN after 5 s + 2 s). Clearing it returned AUTOMATIC. A 10 s
  manual NS green held, then expired back to AUTOMATIC. Zero errors.
- **Test fix:** the integration test first generated command ids from a counter that restarted
  every run. Ids are global and permanent, so reruns collided (`COMMAND_ID_CONFLICT`, correct
  behaviour). The ids are now unique per run.

---

## M. Phase 8 implementation decisions (crash recovery)

### ED-071 Recovery is a state-machine event
- `RECOVERY_STARTED`, a pure reducer step:
  1. abandon the pending command (`COMMAND_ABANDONED`, reason `RESTART`; stored status
     `ABANDONED`);
  2. actual becomes UNKNOWN, with `possibleAspects` = last confirmed aspect + abandoned target;
  3. controller becomes UNKNOWN;
  4. record `RECOVERY_STARTED` with the previous actual, possible aspects, abandoned command and
     the mode and goal to resume.
- Overdue manual overrides expire first, through the existing per-event expiry.
- The descent is done by the ordinary planner and kernel. No recovery-specific signal logic
  exists, so recovery cannot bypass clearance.
- Mode and goal are kept: AUTOMATIC, MANUAL, EMERGENCY and DEGRADED all resume as persisted. A
  fault survives a restart and still needs an operator reset (ED-016).
- **Requirements:** REC-004.

### ED-072 Recover before serving traffic
- `server.ts` awaits `application.start()` (simulator restore, `recoverAll`, maintenance
  loop) before `listen()`.
- `recoverAll` processes at most 3 junctions at a time (ED-064). A junction whose recovery
  fails is logged and stays fail-safe through timeouts and the sweep. If startup itself fails,
  the process exits non-zero and Docker restarts it.
- Shutdown handles a server that never started listening.
- With about 900 junctions (the test database) recovery took 24 s before `listen`; the dev
  database's handful of junctions recover almost instantly.
- **Requirements:** REC-004.

### ED-073 Simulator restore
- On startup the simulated controller's displayed aspect is set from each junction's last
  persisted confirmed aspect, before recovery.
- Simulator settings (AUTO_ACK, latency, failure injection) are deliberately not persisted;
  they reset to defaults on restart.
- **Requirements:** ED-018.

### ED-074 Verification
- **Unit (10):** recovery from a confirmed green, unconfirmed yellow, mid-yellow with ALL_RED
  unconfirmed, unconfirmed green, ALL_RED, DEGRADED, expired manual, valid manual, EMERGENCY, and
  a failed recovery (timeout → DEGRADED).
- **Property:** a `restart` action in the safety simulation. Invariants: actual and controller
  UNKNOWN after a restart, no pending command survives, no green straight after, DEGRADED kept.
  Passes at 5,000 runs.
- **Integration (4):** a second application instance on the same database recovers, with exact
  command history and fresh holds checked. DEGRADED is kept, an expired manual is dropped, and
  queues and audit survive (AUD-004, REC-001).
- **Mutation check:** a recovery that keeps the pre-crash actual state → 11 tests fail.
  Reverted.
- **Crash drills:** a hard-killed server process (test database) and `docker compose kill`
  (dev database, JUNCTION_A, afterwards reset to AUTOMATIC). Both recovered correctly with zero
  errors. In the Docker drill the crash happened during a fail-safe descent; the junction
  correctly stayed DEGRADED.
- **Test fix:** the restart test's second instance needed its virtual clock set after the
  crash time, because each instance's fake clock starts at real "now".
- **Requirements:** REC-005, AUD-004.

## N. Phase 9 implementation decisions (backend hardening quality gate)

### ED-075 Coverage tooling and thresholds
- **Decision:** `@vitest/coverage-v8` 5.1.2 (pinned exactly, same version as Vitest) and
  `npm run test:coverage`, measured over both test projects. The run fails below 85 % lines
  overall or 95 % lines in `src/domain/**`, where every safety rule lives.
- **Excluded:** the generated Prisma client and `src/server.ts` (the process entry point, covered
  by the crash drills and the Docker first-install check instead).
- **Alternatives:** Istanbul instrumentation (slower; not needed on Node 24); no threshold
  (coverage could silently fall).
- **Result (final gate run):** 96.09 % lines, 91.24 % branches, 95.44 % statements, 94.93 %
  functions; domain folders 98.5–100 % lines. The HTML report goes to `backend/coverage/` (gitignored).
- **Requirements:** INF-008, testing requirements.

### ED-076 Error codes are a closed, documented set
- **Decision:** `ERROR_CODES` in `api/validators/common.schemas.ts` lists all 20 codes. The
  OpenAPI `ErrorResponse.code` is that enum. `HttpError.code` is typed as `ErrorCode`, and the
  error handler and command route only forward a code that is in the set (`isErrorCode`).
  Anything else becomes `INTERNAL_ERROR`. A domain validation error is mapped to
  `VALIDATION_ERROR`.
- **Reason:** Clients (and the operator console) can switch on codes safely, and the documented
  contract cannot drift from the implementation.
- **Guard test:** `tests/architecture/api-contract.test.ts` checks that the documented enum
  equals `ERROR_CODES`, and that every code the source can produce (application error classes,
  `new HttpError(...)`, forwarded policy rejections) is in it.
- **Requirements:** API-011, API-010.

### ED-077 Contract guard tests
- **SAF-004 (intents only):** every request body and parameter in the OpenAPI document is
  scanned, `$ref`s resolved recursively, for a signal colour, aspect, goal or direction-colour
  map. The only exemption is the controller's own feedback (`reported_signals` on
  `POST /api/controller/ack`), which is classified and can only ever cause a fault. A
  self-check proves that the scan sees real request fields.
- **ARC-005:** no file under `src/` names the junction `JUNCTION_A` as a whole word, except API
  documentation examples (validators, OpenAPI builder). The seed must still name it. The
  whole-word match was needed because the first version flagged the error code
  `JUNCTION_ALREADY_EXISTS`.
- **No history edits:** the API has no DELETE or PATCH endpoint. Its only PUT is the
  simulator's settings.
- **Requirements:** SAF-004, ARC-005, AUD-003.

### ED-078 Hardening verification
- **Dead code removed:** `tickAll` (replaced by the bounded sweep), `allowedTargetsFrom`,
  `TimerScheduler.pendingWakeups` and `findRecentCommands` (port and repository). There is no
  behaviour change; the full suite passed before and after.
- **New unit tests:** the logger (level, and redaction of credentials, cookies, API keys and
  connection strings), the system clock, and the maintenance loop (periodic, never overlapping,
  survives a failing run, stops cleanly).
- **Security review:** the only raw SQL is the constant health probe `SELECT 1`. There is no
  `console`, `eval` or child process in `src/`, no secret literals, and responses carry no stack
  traces or SQL.
- **Clean install:** fresh `npm ci`, then type-check, lint, format check, build, `npm ls` and
  `npm audit` (0 findings).
- **First install:** the full stack in a throwaway Compose project (`-p fti-verify`, its own
  ports) from an empty volume. It took 137 s: 4 migrations applied, seed created JUNCTION_A, the
  test database existed, recovery ran before listening, and health, Swagger and the frontend
  returned 200 with no errors. Only that project's volume was removed afterwards; the
  development volume was untouched.
- **Stability:** the full suite twice in a row, 443/443 both times. Safety property at 10,000
  runs; presence and scheduling properties at 2,000 runs.
- **Load (host server on the test database):**
  - 200 vehicles on one junction, every event sent twice (400 parallel requests per phase),
    passed. Arrivals took 7.1 s and clearances 10.6 s.
  - 3 junctions at once with 40 and with 60 vehicles each passed, at 2.7–5.1 s per phase.
  - With 3 × 400 simultaneous new connections, some were refused at the TCP level
    (`ECONNREFUSED`). The refused requests never reached the application. The partially loaded
    junctions stayed consistent: active vehicles equalled stored arrivals without a clearance,
    with no server errors. This is recorded as a known limitation, not changed: real
    controllers keep connections open, and a production deployment would sit behind a proxy.
- **Restart under load:** a server was hard-killed during a 300-vehicle burst, with 114 events
  committed. After the restart:
  - recovery ran before `listen`;
  - there were 114 active vehicles, matching the 114 stored arrivals;
  - there were no duplicate event ids and no partial writes;
  - the junction recovered to ALL_RED with its mode kept;
  - a fresh burst on it passed;
  - there were zero error logs.
- **Requirements:** CON-001, CON-007, JUN-004, REC-005, ARC-003.

### ED-079 Known limitations (accepted for this assessment)
- No authentication or authorization (ED-021). The simulator endpoints are an open
  development tool.
- No rate limiting beyond the 16 KB body limit and the 1,000-task per-junction cap
  (503 `SERVICE_BUSY`).
- Single backend instance (ED-052).
- `GET /api/junctions` is not paginated.
- Startup recovery time grows with the junction count, by design: no traffic is served in an
  unknown state.
- Simulator settings reset on restart (ED-073).
- Each is listed in README §5 with its reason.

## O. Phase 10 implementation decisions (operator console foundation)

### ED-080 Frontend dependencies
- **Added (pinned exactly):** `@tanstack/react-query` 5.108.6, `react-hook-form` 7.93.0,
  `@hookform/resolvers` 7.0.12, `zod` 4.6.7 (same as the backend), `lucide-react` 1.88.0,
  `radix-ui` 1.8.3, `class-variance-authority` 0.7.1, `clsx` 2.1.1, `tailwind-merge` 3.7.3.
- **Added for tests:** `vitest` 5.1.2 (same as the backend), `@testing-library/react` 16.3.3,
  `@testing-library/dom` 10.4.2, `jsdom` 31.0.1 and `@vitejs/plugin-react` 6.3.1.
- No peer conflicts with React 19.3, so no `--force` or `--legacy-peer-deps`. `npm audit`: 0.
- `motion` (Framer Motion) is deferred to Phase 11, where the signal animation needs it.
- **Requirements:** INF-008, UI-001.

### ED-081 shadcn/ui components written by hand, not by the CLI
- **What happened:** `shadcn` 4.24.1 `init` was tried first, as planned. Its current default
  style:
  - uses Base UI (`@base-ui/react`) instead of Radix;
  - adds `shadcn`, `tw-animate-css` and its `cn` helper package with `^` ranges;
  - downloads the Geist font from Google at build time.
  
  That breaks exact pinning and the offline Docker build, which deliberately uses a system font
  stack (see `globals.css`).
- **Decision:** the CLI changes were removed by hand. The few components needed (Button, Card,
  Badge, Input, Label, Alert, Skeleton, Dialog) are written in shadcn/ui style: Radix
  primitives, `cva` variants, and `cn` = `clsx` + `tailwind-merge`. They live in
  `src/components/ui/`.
- **Consequence:** same look and API as shadcn/ui; no runtime dependency on the CLI.
- **Requirements:** UI-001, INF-008.

### ED-082 Browser calls the backend; responses are validated
- The browser calls `NEXT_PUBLIC_API_BASE_URL` directly; there are no Next.js proxy routes.
  Backend CORS already allows the console origin.
- `apiFetch` (`src/lib/api/client.ts`) is the only network path, with a 10 s timeout and
  `cache: 'no-store'`. Every failure becomes a typed `ApiError` of one of three kinds:
  - `http`: the backend's envelope, with code, message, details and request id;
  - `unreachable`: no answer at all (network, CORS or timeout);
  - `contract`: an answer that doesn't match the documented schema.
- Response schemas are hand-written Zod mirrors of `docs/api/openapi.json`. A generator was
  not used, to keep one Zod version and no extra tool. `tests/contract.test.ts` checks the
  mirror's fields, enums, timing limits and relied-on error codes against the exported
  document.
- Error codes are kept as strings in the console, so a code added later is still shown with its
  message.
- **Requirements:** UI-001, UI-015, API-011.

### ED-083 Stale data is marked, never presented as current
- **Problem found in live testing:** during a backend outage, the card kept showing the last
  "Online / In sync" values as if they were current.
- **Decision:** when the latest refresh failed, the card keeps the last known values but fades
  them and shows "Out of date — last received HH:MM:SS". The outage banner explains why. The
  card always shows when data was last received.
- **Reason:** in a safety console, a stale "all good" is more dangerous than no data.
- **Test:** `tests/junction-overview.test.tsx`, plus a live outage check
  (`docker compose stop backend` / `start`).
- **Requirements:** UI-015.

### ED-084 Routing, polling and forms
- **Routing:** `/` forwards to the first junction, or offers to create one.
  `/junctions/[junctionId]` keeps the selection in the URL. Because Cache Components is
  enabled, the params are read inside `<Suspense>`. The fallback is a static skeleton without
  data hooks, so it can never redirect. Malformed or unknown ids show "not found".
- **Polling:** health and the junction list every 5 s. Polling pauses while the tab is hidden,
  and does not refetch on window focus. A query retries once, and only when the backend was
  unreachable.
- **Create form:**
  - React Hook Form + Zod with the backend's rules: id pattern, name length, timing ranges
    including the 5 s yellow and 2 s all-red safety minimums, and max green ≥ min green.
  - Timings are entered in whole seconds and sent as milliseconds.
  - Server errors: `JUNCTION_ALREADY_EXISTS` is shown on the id field; validation details are
    mapped onto their fields; anything else appears as a banner.
  - The backend remains the authority.
- **Accessibility:** every status is text plus colour, the switcher is a native select, form
  errors are linked with `aria-describedby`, and the dialog is a Radix focus-trapped dialog.
- **Requirements:** UI-013, UI-014, UI-015, UI-016.

## P. Phase 11 implementation decisions (live intersection view)

### ED-085 Visual language and animation
- **Palette:** a control-room look. Cool slate neutrals, one soft vertical page gradient, and
  light gradients on headers and banners. Signal colours (`--signal-red/yellow/green`) are
  clear but not saturated, and carry meaning only, never decoration. Icons come from Lucide;
  there is no emoji, neon or glass effect.
- **Motion:** `motion` 15.0.1 (Framer Motion, pinned).
  - Lamp colours cross-fade with a soft glow.
  - Queued vehicles slide in and fade out.
  - A moving dashed outline marks a command awaiting acknowledgement.
  - Banners slide in and out; queue numbers roll when they change.
  - Score and green-time bars animate; the mode badge animates on a mode change.
  - `MotionConfig reducedMotion="user"` follows the operating system's "reduce motion" setting.
- **Requirements:** UI-016.

### ED-086 What the intersection shows, and what it must never show
- **The confirmed (actual) colour is the main lamp.** The commanded (desired) colour is a small
  marker, ringed while it differs from the actual. A commanded green is never drawn as if it
  were lit.
- **An unknown actual state** (after a fault or a restart) is drawn as a dimmed head with "?"
  and a dashed outline, never as red or green. In DEGRADED mode the junction box is hatched.
- **Every colour also appears as text:** in the per-approach table and in the graphic's
  accessible label.
- **Countdowns use the server clock:** the snapshot's `server_time` plus the local time elapsed
  since it arrived. This covers the ACK deadline, the manual expiry, "for N s" and green
  elapsed, so a wrong PC clock cannot distort them. When the data is out of date, the clock
  freezes.
- **Requirements:** UI-002, UI-003, UI-004, UI-005, SAF-005 (presentation).

### ED-087 Snapshot contract and polling
- `JunctionSnapshotSchema` mirrors `JunctionSnapshot` completely.
- `tests/contract.test.ts` walks both structures recursively: fields and enums at every level,
  with `$ref`s resolved. A self-check proves the comparison detects a drift.
- `fault_reason` stays an open string; known reasons get operator wording (`faultLabel`).
- The snapshot is polled every 1 s, so the 5 s yellow and 2 s all-red phases are visible. A
  query retries once, and only when the backend was unreachable. A 404 shows "Junction not
  found".
- The live view loads the junction by id independently of the list, so a junction created
  seconds ago is shown immediately.
- **Requirements:** UI-006, API-010.

### ED-088 Problems found in live testing and fixed
- **"?" stayed after recovery:** two `AnimatePresence` children had no `key`, so their exit
  never ran. All animated conditional elements now carry keys.
- **Misleading loading text:** the switcher said "No junctions yet" while the list was still
  loading. It now says "Loading junctions…" (tested).
- **Label overlap:** the West label "(1 emergency)" ran into the road. The emergency count is
  now a separate red line.
- **Live check:** run against the dev stack on `UI_TEST_D` only. It covered:
  - real arrivals → NS green chosen by the scheduler;
  - an emergency from the West → preemption through yellow and all-red to EW green;
  - controller OFFLINE → DEGRADED with "?" heads and the emergency held;
  - online + `RETURN_TO_AUTOMATIC` → fault reset, emergency served;
  - a manual request during the emergency → correctly refused with `EMERGENCY_ACTIVE`;
  - after clearing the emergency, a manual NS green with its banner and countdown;
  - every test vehicle cleared at the end;
  - a backend outage → the whole view faded and marked out of date;
  - phone width with no horizontal overflow.
- **Requirements:** UI-015, UI-016.

## Q. Phase 12 implementation decisions (operator controls and stress test)

### ED-089 The console remembers the vehicles it sent (no new backend endpoint)
- The API has no "list waiting vehicles" endpoint, but a clearance needs the vehicle id. The
  console stores the vehicles it reported as arrived, per junction, in `localStorage`. The
  stored data is validated with Zod and shared across tabs. Each vehicle gets a **Clear**
  button, and there is **Clear all**.
- Vehicles sent from elsewhere (Swagger, scripts) can be cleared by id. That clearance uses the
  current epoch second as its `sequence_no`, so it is newer than anything a test client sent.
  It uses the selected approach and type; the backend accepts a mismatch and audits it
  (ED-050).
- **Alternative rejected:** a read-only `GET /api/junctions/:id/vehicles`. It would change the
  backend after its approved quality gate.
- **Requirements:** UI-007.

### ED-090 Controls send intents; the backend stays the authority
- Each action gets a fresh UUID as its `event_id` / `command_id` and is never retried
  automatically. Arrivals use `sequence_no` 1 and clearances 2.
- Device timestamps come from the backend's clock (`server_time` plus the time elapsed since),
  so a PC clock running ahead cannot trip the "60 s in the future" rule.
- Nothing the backend decides is pre-blocked: a manual request during an emergency is sent and
  its 409 `EMERGENCY_ACTIVE` is explained in plain words. Only inapplicable actions are disabled,
  such as ACK with no pending command, auto-acknowledge mode, or an invalid duration or
  operator id.
- After every action, the snapshot, simulator and junction-list queries are refreshed
  immediately.
- **Requirements:** UI-007, UI-008, UI-009, UI-010, SAF-004.

### ED-091 Problems found in live testing and fixed
- **Manual acknowledgement was too slow to see:** with 1 s polling, a pending command first
  appeared with only 1.5–1.9 s of its 3 s deadline left. While the simulator is in manual
  acknowledge, the snapshot is now polled every 250 ms; commands appear with 2.7–2.8 s left
  (measured).
- **Stale result lines:** "Armed: misreport…" stayed visible after the failure had fired.
  Result lines now fade after 6 s, and refusals and errors after 12 s.
- **A Phase 11 test assumption:** "Automatic mode" now also appears as a panel section title,
  so the test targets the badge.
- **Requirements:** UI-010, UI-015.

### ED-092 The concurrent stress test
- **One click builds five requests** and starts them in the same tick, before awaiting any
  (`fireConcurrently`):
  - a truck from North;
  - an emergency vehicle from East;
  - a manual North–South override;
  - the truck's event again (same `event_id`);
  - a forklift from West.

  A unit test proves that all five are in flight before any of them has answered.
- **Verdict (`evaluateStress`):**
  - the duplicate counted once;
  - the queue grew by exactly 3;
  - the emergency won over the manual request, in either order: refused with
    `EMERGENCY_ACTIVE`, or applied first and then suspended. A junction already in fail-safe
    must refuse the manual request and hold the emergency;
  - the goal is the oldest emergency's axis;
  - over 10 s of 0.5 s sampling, no conflicting signals and only legal confirmed-aspect steps
    (green → yellow → all-red → green). Yellow (≥ 5 s) and all-red (≥ 2 s) last longer than
    the sampling interval, so a skipped step would be visible.
- The order the backend processes the requests in varies; the verdict reports which safe order
  happened and never assumes one.
- **Live results (production build, `UI_TEST_E`):** two runs passed every check. All five
  requests started within 1.1–1.3 ms of each other. In both runs the manual request was
  processed first and then suspended. The other order is covered by unit tests. One run showed
  the "redirected, never interrupted" rule: EW_GREEN → EW_YELLOW → ALL_RED → EW_GREEN.
- **Requirements:** UI-011, CON-001, SAF-010.

## R. Phase 13 implementation decisions (filterable audit history)

### ED-093 Audit history as a tab with server-side filtering
- **Route and tabs:** `/junctions/[junctionId]/history`, with **Live view | Audit history** tabs
  (Motion underline). The junction switcher keeps the current tab.
- **Filters run on the server,** using the backend's indexed query parameters (`event_type`,
  `direction`, `mode`, `from`/`to`) and its keyset cursor (50 per page). Client-side filtering
  would have meant downloading the whole log.
- **Filters live in the URL** (`?type=…&direction=…&mode=…&from=…&to=…`) and are read with
  `useSearchParams` inside the route's Suspense boundary. A reload or a shared link keeps them;
  invalid values are ignored.
- **Updates:** the first page refreshes every 3 s (the loaded pages are refetched), with a
  switch to pause while reading. New rows fade in with a brief highlight.
- **Requirements:** UI-012, AUD-001, AUD-002, AUD-005.

### ED-094 Readable entries
- `src/lib/audit-events.ts` lists the 25 types the backend records, grouped into Traffic,
  Signals, Modes, Faults & controller, and System, with labels and category colours.
- `summarize()` turns each entry's recorded details into one line in operator words: scores for
  scheduler decisions, fault reasons, vehicle waits, refusals with their code, unmet reset
  preconditions. An unknown type falls back to its readable name.
- Every row expands to show the full details JSON, the entry id, the recorded time and the
  request id.
- "N s ago" uses the backend clock estimated from the cached snapshot.
- **Contract guard:** a test scans the backend source and fails if the console names an event
  type the backend never records. A self-check proves the scan reads the backend.
- **Requirements:** UI-012, AUD-006.

### ED-095 Verification
- **Unit (14 new):** query building with the cursor; URL round-trip with invalid values
  ignored; 7 summaries including the fallback; row expansion; URL filters reaching the request;
  **Load older** with the cursor; filter changes written to the URL; the filtered-empty state
  with clear. Plus the history contract and the backend-type check.
- **Live (dev stack, `UI_TEST_E`, read-only):**
  - the type filter (10 faults: NACK, offline, misreport, ACK timeouts);
  - combined filters loaded from the URL (5 East + Emergency rows);
  - row expansion;
  - clear, and paging 50 → 100 → 150 → 187 to "Beginning of the history reached";
  - all counts **equal the database** (187 / 10 / 5);
  - switching junction keeps the tab.
- **Requirements:** UI-012.

## S. Phase 14 (submission readiness)

### ED-096 Submission package and final verification
- **API deliverable:**
  - `docs/api/openapi.json` (OpenAPI 3.1; the final export is identical to the committed file);
  - Swagger UI at `/api-docs`;
  - `docs/api/README.md`: endpoint list, Postman/Insomnia import, and a curl walkthrough.

  No separate Postman collection: the OpenAPI file imports directly and cannot drift.
- **The walkthrough was run verbatim** against a clean install, and that caught a documentation
  bug: the example timestamps were *local* time written as UTC, so they lay in the future, and
  the backend correctly rejected them (400, "more than 60 s ahead"). The examples now use a past
  UTC timestamp, with a note explaining the rule.
- **Clean install from the committed code:**
  - `git archive` of `master` (`5b05769`) into a throwaway folder; read-only on the repository,
    with no clone or branch;
  - run as Compose project `fti-final` on its own ports;
  - 4 migrations applied, seed created JUNCTION_A, the test database exists, and recovery ran
    before listening;
  - health, Swagger and the console returned 200, and the console reached its own backend (CORS);
  - from that copy, a clean `npm ci` then **backend 443/443** (against its own test database)
    and **frontend 69/69**.

  Afterwards only the `fti-final` project's volume was removed (approved by the owner); the
  development volume was untouched.
- **Final gates on the branch:**
  - backend typecheck, lint, format, build, `test:coverage` (443/443; lines 96.09 %, branches
    91.24 %), audit 0;
  - frontend typecheck, lint, format, 69/69 tests, build, audit 0.
- **Documentation:** a README status block, deliverables, an "Evaluate in 5 minutes" guide, the
  console assumptions (§4), remaining items and next steps (§5), and an honest AI-usage account
  (§6). Requirements end with 122 rows: 101 `AUTOMATED_TEST_VERIFIED`, 20 `IMPLEMENTED`, 1
  `NOT_STARTED` (MQTT, optional). None are `MANUALLY_VERIFIED`, because that status is reserved
  for owner-confirmed checks.
- **README rewritten for submission:**
  - a table of contents, highlights and a system diagram;
  - a **database ERD** (Mermaid, generated from `schema.prisma`), a table of roles, and the
    integrity rules enforced by the database (append-only triggers, the one-pending-command
    index, CHECKs);
  - each mandatory section split into numbered subsections;
  - §4 completed with ambiguities, domain assumptions, an **edge-case table** and a
    **trade-off table**;
  - §5 with explicit Completed, **Partially implemented**, Not implemented, Known limitations,
    Quality gates and Next steps;
  - a testing-strategy overview;
  - a correction: §3 listed three crash drills under "Two real crash drills".

  Both Mermaid diagrams were parsed and rendered with `mermaid` 11 before submission; the
  overlapping labels were fixed. Claims new to the rewrite were checked against the code, for
  example that the outbox sweep only re-sends `PENDING` commands, so recovery's abandoned
  commands are never sent; one wording was corrected (the fault-reset refusal lists its unmet
  preconditions in the audit entry, not in the HTTP response).
- **Requirements:** API-010, DOC-001…DOC-008.
