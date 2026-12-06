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

### ED-030 Prisma 7 requirements for Phase 2 (recorded, not implemented)
- Matching `prisma` CLI and `@prisma/client` (7.10.1); `@prisma/adapter-pg` + `pg` driver adapter;
  `prisma.config.ts` (schema path, migrations, seed command); explicit client generation (generated
  client output inside `src/`, excluded from lint/format); explicit pool sizing; `$disconnect()`
  and pool shutdown in graceful shutdown. No Prisma 6 patterns (no `url` in `datasource` block,
  no implicit `prisma-client-js` generation on install).
- **Migration strategy with a production image that excludes dev dependencies:** a one-shot
  Compose `migrate` service built from the Dockerfile's build stage (which has the Prisma CLI)
  runs `prisma migrate deploy` and exits; `backend` depends on it with
  `condition: service_completed_successfully`. The runtime image stays lean.
