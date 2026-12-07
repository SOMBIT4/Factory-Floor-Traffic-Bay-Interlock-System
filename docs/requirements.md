# Requirements Traceability

Source tags: **PDF** = assessment document, **MI** = project owner's master instructions,
**ASM** = necessary assumption, **ENG** = engineering decision, **OPT** = optional/bonus.

Status values: `NOT_STARTED`, `IN_PROGRESS`, `IMPLEMENTED`, `AUTOMATED_TEST_VERIFIED`,
`MANUALLY_VERIFIED` (only after the project owner confirms), `PARTIAL`, `BLOCKED`.

Test codes: U unit · P property · I integration · C concurrency · R restart/recovery ·
E end-to-end · A architecture · D Docker verification · M manual.

Decision references (ED-xxx) point to `docs/engineering-decisions.md`.

## Architecture (ARC)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| ARC-001 | REST transport layer | PDF | `backend/src/api/` (routes, validators, serializers, middleware); no business logic | I (every route); A: `tests/architecture/api-contract.test.ts` | 2–9 | AUTOMATED_TEST_VERIFIED — junction, health, telemetry, history, controller, simulator and command routes |
| ARC-002 | Framework-agnostic domain, testable without HTTP/browser | PDF | `src/domain/` (junction, safety, control): pure and deterministic; import rule + determinism rule (no clock, randomness or timers) | A: `tests/architecture/domain-boundaries.test.ts`; U; P | 1–3 | AUTOMATED_TEST_VERIFIED |
| ARC-003 | Junction state + audit persist across restarts | PDF | PostgreSQL 17 + Prisma 7 (`junctions`, `junction_states`, `audit_logs`) | D (container recreate, first install from an empty volume); R: `tests/integration/recovery.test.ts`; crash drills | 2, 8, 9 | AUTOMATED_TEST_VERIFIED |
| ARC-004 | Controller adapter simulating PLCs | PDF | `SignalController` port; `infrastructure/controller-adapter/simulated-controller.ts` (ED-058) | U: `tests/unit/infrastructure/simulated-controller.test.ts`; I: `tests/integration/controller.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| ARC-005 | No hardcoded Junction A | PDF | Junction id always a parameter; `JUNCTION_A` named only in `prisma/seed.ts` (and as an example value in API documentation schemas) | A: `tests/architecture/api-contract.test.ts` (whole-word scan of `src/`); I: `tests/integration/seed.test.ts` | all, 9 | AUTOMATED_TEST_VERIFIED |
| ARC-006 | Modular monolith, backend/ + frontend/ | MI | Monorepo skeleton | review | 1 | IMPLEMENTED |
| ARC-007 | MQTT transport | OPT | Not planned (needs approval) | – | – | NOT_STARTED |

## Safety invariants (SAF)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| SAF-001 | NS and EW never GREEN simultaneously | PDF | Aspect enum (conflict unrepresentable) + kernel + report classifier (ED-001/002/040) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts` | 3 | AUTOMATED_TEST_VERIFIED — domain level; re-verified end-to-end with the controller (Phase 5) |
| SAF-002 | GREEN→YELLOW(≥5s)→ALL_RED(≥2s)→GREEN | PDF | Transition graph + clearance holds in the kernel; holds measured from persisted ACK receipt | U, P; I: `tests/integration/controller.test.ts` (full persisted cycle, gaps asserted) | 3, 5 | AUTOMATED_TEST_VERIFIED |
| SAF-003 | No direct GREEN→GREEN | PDF | Edge absent from graph (ED-041) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts` | 3 | AUTOMATED_TEST_VERIFIED — domain level |
| SAF-004 | Clients submit intents only | PDF | No endpoint accepts a signal colour, aspect or goal. Telemetry, operator commands and junction creation are intents; the controller's own `reported_signals` can only ever cause a fault (ED-076) | A: `tests/architecture/api-contract.test.ts` (scans every request schema in the OpenAPI document, with a check that the scan is not vacuous); no DELETE/PATCH endpoints | 4–7, 9 | AUTOMATED_TEST_VERIFIED |
| SAF-005 | Separate desired_state and actual_state | PDF | goal / desired / actual persisted separately; `sync_status` written from `syncStatusOf` (ED-044, ED-056) | U, P; I: `tests/integration/controller.test.ts` | 3, 5 | AUTOMATED_TEST_VERIFIED |
| SAF-006 | Divergence / timeout → DEGRADED / FAIL_SAFE | PDF | NACK, 3 s ACK timeout, OFFLINE, mismatching/conflicting report → DEGRADED + descent (ED-045) | U, P; I: `tests/integration/controller.test.ts`; C: `tests/concurrency/controller-feedback.test.ts` | 3, 5 | AUTOMATED_TEST_VERIFIED |
| SAF-007 | Clearance holds start at confirmed execution | MI | `actual_since` = ACK receipt (ED-004) | U, P; I: `tests/integration/controller.test.ts` | 3, 5 | AUTOMATED_TEST_VERIFIED |
| SAF-008 | Validate controller-reported states | MI | `reported_signals` classified; CONFLICT / INVALID / mismatch are faults | U; I: `tests/integration/controller.test.ts` (MISREPORT, conflicting report) | 3, 5 | AUTOMATED_TEST_VERIFIED |
| SAF-009 | No new GREEN while actual unknown / degraded | MI | Kernel preconditions (ED-041) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts` | 3, 5 | AUTOMATED_TEST_VERIFIED — domain level |
| SAF-010 | Emergency/manual/retries/concurrency never bypass clearance | PDF, MI | Single kernel path; sources only set goals; reducer refuses goals contradicting the arbitration target (ED-068) | U: `tests/unit/domain/arbitration.test.ts`; P: `tests/property/safety-invariants.property.test.ts`; I: `tests/integration/arbitration.test.ts` | 3, 7 | AUTOMATED_TEST_VERIFIED |

## Telemetry (TEL)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| TEL-001 | `POST /api/telemetry/events` | PDF | `telemetry.routes.ts` → IngestTelemetryEvent (executor + one transaction) | I: `tests/integration/telemetry.test.ts`; C: `tests/concurrency/telemetry-ingestion.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-002 | VEHICLE_ARRIVED / VEHICLE_CLEARED | PDF | Zod enum + domain rules (`vehicle-presence.ts`) | U, I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-003 | event_id, vehicle_id, vehicle_type, sequence_no, timestamp | PDF | `TelemetryEventRequestSchema` (ED-008, ED-053) | I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-004 | Priority EMERGENCY > TRUCK > FORKLIFT > EMPLOYEE_VEHICLE | PDF | EMERGENCY preempts (ED-013); TRUCK 30 / FORKLIFT 20 / EMPLOYEE_VEHICLE 10 scheduling points | U; I | 4, 6, 7 | AUTOMATED_TEST_VERIFIED |
| TEL-005 | Reject malformed payloads | PDF | 400 VALIDATION_ERROR (incl. AGV, future timestamp > 60 s, unknown fields); nothing stored | I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-006 | Persistent dedup by event_id | PDF, MI | `telemetry_events` PK + payload hash; replay of stored outcome (ED-009, ED-049) | U; I: `tests/integration/telemetry.test.ts`; C: `tests/concurrency/telemetry-ingestion.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-007 | Out-of-order sequence_no handled safely | PDF | Per (junction, vehicle) last sequence; IGNORED_STALE; tombstones (ED-010) | U; P: `tests/property/vehicle-presence.property.test.ts`; I: `tests/integration/telemetry.test.ts`; C: `tests/concurrency/telemetry-ingestion.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-008 | Queues never below 0 | PDF | COUNT of ACTIVE vehicles (ED-011) | P; C: `tests/concurrency/telemetry-ingestion.test.ts` (sampled during burst) | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-009 | junction_id + direction in payload | ASM | ED-008 | I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-010 | Same event_id, different payload → conflict | MI | 409 EVENT_ID_CONFLICT (ED-009) | U; I: `tests/integration/telemetry.test.ts`; C: `tests/concurrency/telemetry-ingestion.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-011 | Concurrent duplicates applied once | MI | Executor + PK + race recovery in repository | C: `tests/concurrency/telemetry-ingestion.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-012 | Duplicate arrival/clear, clear without arrival, direction change | MI | ALREADY_ACTIVE / ALREADY_CLEARED / CLEARED_WITHOUT_ARRIVAL / 409 VEHICLE_STATE_CONFLICT; clearance mismatch accepted + audited (ED-010, ED-050) | U; I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-013 | Event + state + queue + audit committed atomically | MI | One interactive transaction per event (ED-051) | I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |

## Scheduling (SCH)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| SCH-001 | Score by queue, priority, wait, starvation | PDF | `scheduler.ts`: points = 10 + priority + min(wait_s, 300); starvation 45 s (ED-012, ED-061) | U: `tests/unit/domain/scheduler.test.ts`; P: `tests/property/scheduling.property.test.ts`; I: `tests/integration/scheduling.test.ts` | 6 | AUTOMATED_TEST_VERIFIED |
| SCH-002 | Formula documented | PDF | README §2 (formula, rules table, worked example, guarantees) | doc | 6 | IMPLEMENTED |
| SCH-003 | Deterministic decisions | PDF | Pure scheduler + reducer, injected clock, determinism lint rule | A; U: `tests/unit/domain/scheduler.test.ts`; P: `tests/property/scheduling.property.test.ts` (replay) | 3, 6 | AUTOMATED_TEST_VERIFIED |
| SCH-004 | No blocking sleep; non-blocking timers | PDF | Domain returns `SCHEDULE_WAKEUP`; `TimerScheduler` only enqueues TICKs; nothing blocks (ED-057) | A; U: `tests/unit/infrastructure/timer-scheduler.test.ts`; I | 3, 5 | AUTOMATED_TEST_VERIFIED |
| SCH-005 | Min/max green + hysteresis | ENG | MIN_GREEN 10 s, MAX_GREEN 60 s, +20 margin; boundaries tested | U: `tests/unit/domain/scheduler.test.ts`; P: `tests/property/scheduling.property.test.ts` (never switches before MIN_GREEN); I: `tests/integration/scheduling.test.ts` | 6 | AUTOMATED_TEST_VERIFIED |
| SCH-006 | Stale/duplicate timer callbacks harmless | MI | TICK re-derives everything from persisted state; duplicate instants collapse; scheduler only acts when settled | U; C: `tests/concurrency/scheduling-burst.test.ts` | 5–6 | AUTOMATED_TEST_VERIFIED |

## Emergency and manual (EMG / MAN)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| EMG-001 | Emergency triggers safe transition to its direction | PDF | EMERGENCY_UPDATE → goal = emergency axis green; kernel clearance (ED-013, ED-067) | U: `tests/unit/domain/arbitration.test.ts`; I: `tests/integration/arbitration.test.ts`; P: `tests/property/safety-invariants.property.test.ts`; live run | 7 | AUTOMATED_TEST_VERIFIED |
| EMG-002 | Policy: emergency during MANUAL | PDF | Manual suspended (expiry keeps running), resumes after the emergency if not expired | U: `tests/unit/domain/arbitration.test.ts`; I: `tests/integration/arbitration.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |
| EMG-003 | Multiple / conflicting emergencies | MI, ENG | FIFO by oldest arrival (`oldestEmergency`) | U: `tests/unit/domain/arbitration.test.ts`; I: `tests/integration/arbitration.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |
| EMG-004 | Return to correct mode afterwards | ENG | MANUAL if override valid, else AUTOMATIC | U: `tests/unit/domain/arbitration.test.ts`; I: `tests/integration/arbitration.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |
| EMG-005 | Emergency never overrides a fault | MI | DEGRADED: recorded only; served after fault reset | U: `tests/unit/domain/arbitration.test.ts`; I: `tests/integration/arbitration.test.ts`; P: `tests/property/safety-invariants.property.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |
| MAN-001 | `POST /api/junctions/:id/commands` | PDF | `command.routes.ts` → `JunctionControlService.submitOperatorCommand` | I: `tests/integration/arbitration.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |
| MAN-002 | MANUAL_GREEN_REQUEST | PDF | ED-014 (duration 10–900 s, refresh, 409 codes) | U: `tests/unit/domain/arbitration.test.ts`; I: `tests/integration/arbitration.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |
| MAN-003 | RETURN_TO_AUTOMATIC | PDF | ED-014 / ED-016 (incl. fault reset) | U: `tests/unit/domain/arbitration.test.ts`; I: `tests/integration/arbitration.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |
| MAN-004 | Conflicting operator command policy | PDF | MANUAL_TRANSITION_IN_PROGRESS, EMERGENCY_ACTIVE, JUNCTION_DEGRADED | U: `tests/unit/domain/arbitration.test.ts`; C: `tests/concurrency/operator-commands.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |
| MAN-005 | Manual override expiration policy | PDF | Persisted `manual_expires_at`; checked on every event; timer wake-up | U: `tests/unit/domain/arbitration.test.ts`; I: `tests/integration/arbitration.test.ts`; live run | 7 | AUTOMATED_TEST_VERIFIED |
| MAN-006 | Command idempotency by command_id | ENG | `operator_commands` (append-only, payload hash, stored result) | I: `tests/integration/arbitration.test.ts`; C: `tests/concurrency/operator-commands.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |

## Concurrency (CON)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| CON-001 | Events ms apart never corrupt state | PDF | Executor + transaction + conditional update + derived queues (ED-017, ED-051) | C: `tests/concurrency/*.test.ts` (telemetry, controller feedback, operator commands, scheduling burst); mutation check; load check (ED-078) | 4–9 | AUTOMATED_TEST_VERIFIED |
| CON-002 | Strategy documented | PDF | README §1 | doc | 4 | IMPLEMENTED |
| CON-003 | Junctions process independently | MI | Executor keyed by junction | U: `tests/unit/infrastructure/junction-executor.test.ts`; C: `tests/concurrency/telemetry-ingestion.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| CON-004 | Telemetry, commands, acks, timers share protection | MI | `JunctionExecutor.run()` for telemetry, operator commands, controller feedback, timer ticks, simulator | C | 4–7 | AUTOMATED_TEST_VERIFIED |
| CON-005 | No lost commands between commit and dispatch | MI | `controller_commands` as transactional outbox + periodic sweep (ED-056) | I: `tests/integration/controller.test.ts` (dispatch failure re-sent) | 5 | AUTOMATED_TEST_VERIFIED |
| CON-006 | Single-instance scope documented | MI | README §1 (ED-052) | doc | 4 | IMPLEMENTED |
| CON-007 | Real parallel HTTP tests | MI | Listening server + `fetch` + Promise.all | C: `tests/concurrency/telemetry-ingestion.test.ts`, `junction-creation.test.ts`, `controller-feedback.test.ts`, `operator-commands.test.ts`, `scheduling-burst.test.ts`; `npm run telemetry:burst` at 400 parallel requests and 3 junctions at once (ED-078) | 4–9 | AUTOMATED_TEST_VERIFIED |

## Controller simulation (CTL)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| CTL-001 | `POST /api/controller/ack` | PDF | `controller.routes.ts` → `JunctionControlService.handleFeedback` | I: `tests/integration/controller.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| CTL-002 | ACK (= executed) | PDF | ED-015 | I: `tests/integration/controller.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| CTL-003 | NACK | PDF | → DEGRADED, fail-safe descent | I: `tests/integration/controller.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| CTL-004 | OFFLINE | PDF | → DEGRADED, actual UNKNOWN; no commands while offline | I: `tests/integration/controller.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| CTL-005 | Delayed ACK | PDF | `delay_ms` → 202, applied later via scheduler | I: `tests/integration/controller.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| CTL-006 | Correlate by command_id + junction_id | MI | 404 UNKNOWN_COMMAND, 409 COMMAND_JUNCTION_MISMATCH | I: `tests/integration/controller.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| CTL-007 | Ack timeout → DEGRADED | PDF | Persisted deadline (3 s) + timer + sweep | I: `tests/integration/controller.test.ts`; C: `tests/concurrency/controller-feedback.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| CTL-008 | Duplicate/stale/late/unknown/wrong-junction acks | MI | DUPLICATE / IGNORED_STALE / IGNORED_LATE (audited) / 404 / 409 (ED-059) | I: `tests/integration/controller.test.ts`; C: `tests/concurrency/controller-feedback.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| CTL-009 | Reconnect and reconciliation | MI | ONLINE resumes the descent; DEGRADED left only by operator RETURN_TO_AUTOMATIC (ED-016) | I | 5, 7 | AUTOMATED_TEST_VERIFIED |
| CTL-010 | Auto-ACK mode + failure controls | MI | Simulator AUTO_ACK / MANUAL_ACK, online switch, next_response NACK / NO_RESPONSE / MISREPORT | U; I: `tests/integration/controller.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |

## Junctions, audit, recovery (JUN / AUD / REC)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| JUN-001 | `POST /api/junctions` create/configure | PDF | ED-022, ED-031; CreateJunction use case; defaults + ranges; atomic junction + state + audit | U, I, C | 2 | AUTOMATED_TEST_VERIFIED |
| JUN-002 | `GET /api/junctions`, `GET /api/junctions/:id` | MI | Summary list (byte-ordered ids) + snapshot read model (ED-033) | I | 2 | AUTOMATED_TEST_VERIFIED |
| JUN-003 | Seed Junction A | MI | Idempotent `prisma/seed.ts` via CreateJunction; run by Compose `migrate` (ED-034) | I: `tests/integration/seed.test.ts`; D | 2 | AUTOMATED_TEST_VERIFIED |
| JUN-004 | Per-junction isolation | PDF | Junction-keyed data, executor, timers, outbox and recovery; background work bounded so one junction cannot starve others (ED-064) | U: `tests/unit/infrastructure/junction-executor.test.ts`, `timer-scheduler.test.ts`; C: `tests/concurrency/telemetry-ingestion.test.ts` (two junctions under load); load check with 3 junctions at once (ED-078) | 4–9 | AUTOMATED_TEST_VERIFIED |
| AUD-001 | `GET /api/junctions/:id/history` | PDF | Keyset pagination on audit id (ED-054) | I: `tests/integration/history.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| AUD-002 | Filter by event type, direction, mode | PDF | Query params + indexes | I: `tests/integration/history.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| AUD-003 | Immutable audit log | PDF | ED-019: statement-level triggers reject UPDATE/DELETE/TRUNCATE on `audit_logs` (and `telemetry_events`, ED-055); no modify API | I: `tests/integration/audit-immutability.test.ts`, `telemetry.test.ts` | 2, 4 | AUTOMATED_TEST_VERIFIED |
| AUD-004 | Audit survives restarts | PDF | PostgreSQL, append-only | R: `tests/integration/recovery.test.ts`; D (kill/start drill) | 8 | AUTOMATED_TEST_VERIFIED |
| AUD-005 | Time range + pagination | MI | from (inclusive) / to (exclusive) / limit / cursor | I: `tests/integration/history.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| AUD-006 | Records explain why | MI | Telemetry audit details; every state-machine record (COMMAND_*, FAULT_DETECTED, MODE_CHANGED, GOAL_*, FEEDBACK_IGNORED) persisted with details | U; I: `tests/integration/telemetry.test.ts`, `controller.test.ts`, `scheduling.test.ts` (scores and reason in `GOAL_CHANGED`), `arbitration.test.ts` (actor `operator:<id>`), `recovery.test.ts` | 3–8 | AUTOMATED_TEST_VERIFIED — every record carries its actor and details; operator commands, scheduler decisions and recovery included |
| REC-001 | Persist mode, queues, audit | PDF | junction_states, vehicles, audit_logs | R: `tests/integration/recovery.test.ts` (queues and audit after restart) | 2–8 | AUTOMATED_TEST_VERIFIED |
| REC-002 | README: mid-transition crash design | PDF | README §3 (protocol + mid-transition table) | doc | 8 | IMPLEMENTED |
| REC-003 | Persist desired/actual/pending/timestamps/expiry/dedup | MI | junction_states, controller_commands, operator_commands, telemetry_events | R | 3–8 | AUTOMATED_TEST_VERIFIED |
| REC-004 | Startup recovery (conservative descent) | MI, ENG | `RECOVERY_STARTED` before listen (ED-018, ED-071..073) | U: `tests/unit/domain/recovery.test.ts`; P (restart action); R: `tests/integration/recovery.test.ts`; mutation | 8 | AUTOMATED_TEST_VERIFIED |
| REC-005 | Docker restart verified | MI | Hard-kill drill (host process) + `docker compose kill/start` drill | D | 8–9 | AUTOMATED_TEST_VERIFIED — drills run by Claude; owner manual drill pending |

## API and documentation (API / DOC)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| API-001 | `GET /api/health` | MI | 200 `{status:"ok",checks:{database:"up"}}`; 503 when the database is unreachable (2 s probe timeout); used by the Docker health check | I: `tests/integration/health.test.ts`; D | 1, 2 | AUTOMATED_TEST_VERIFIED |
| API-002 | `GET /api/junctions` | MI | `junction.routes.ts` | I | 2 | AUTOMATED_TEST_VERIFIED |
| API-003 | `POST /api/junctions` | PDF | `junction.routes.ts`; 201 + Location; 400/409/413/415/503 | I, C | 2 | AUTOMATED_TEST_VERIFIED |
| API-004 | `GET /api/junctions/:id` | MI | `junction.routes.ts`; 400 malformed id, 404 unknown | I | 2 | AUTOMATED_TEST_VERIFIED |
| API-005 | `POST /api/telemetry/events` | PDF | – | I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| API-006 | `POST /api/junctions/:id/commands` | PDF | – | I: `tests/integration/arbitration.test.ts` | 7 | AUTOMATED_TEST_VERIFIED |
| API-007 | `POST /api/controller/ack` | PDF | – | I: `tests/integration/controller.test.ts` | 5 | AUTOMATED_TEST_VERIFIED |
| API-008 | `GET /api/junctions/:id/history` | PDF | – | I | 4 | AUTOMATED_TEST_VERIFIED |
| API-009 | Swagger UI `/api-docs`, JSON `/api-docs.json` from Zod | MI | `@asteasolutions/zod-to-openapi` (OpenAPI 3.1) from the validation schemas (ED-035) | I: `tests/integration/openapi.test.ts`; M | 2 | AUTOMATED_TEST_VERIFIED — Swagger UI "Try it out" also checked in a browser |
| API-010 | Exported OpenAPI as API docs deliverable | PDF | `npm run openapi:export` → `docs/api/openapi.json` (OpenAPI 3.1, importable into Postman/Insomnia); `docs/api/README.md` with endpoint list and a curl walkthrough | I: `tests/integration/openapi.test.ts` (drift); A: `tests/architecture/api-contract.test.ts`; the walkthrough was run verbatim against a clean install | 2, 14 | AUTOMATED_TEST_VERIFIED — final export identical to the committed file (no drift) |
| API-011 | Consistent error envelope, no stack traces | MI | `{error:{code,message,details?,request_id}}`; 404/400/413/415/409/503/500 (ED-036) | U: `tests/unit/api/error-handling.test.ts`; I; A: `tests/architecture/api-contract.test.ts` (documented codes = `ERROR_CODES` = codes the source can produce, ED-076) | 2, 9 | AUTOMATED_TEST_VERIFIED |
| DOC-001 | README: Architecture & Concurrency Strategy | PDF | README §1: layers, controller path, five concurrency layers, tests, load check, single-instance scope | doc, review | 4–9 | IMPLEMENTED — describes the implemented backend (accuracy pass in Phase 9) |
| DOC-002 | README: Scheduling & State Machine | PDF | README §2: signal model, graph, kernel, state machine, scoring formula and rules, worked example, arbitration table | doc, review | 3–9 | IMPLEMENTED — describes the implemented backend (accuracy pass in Phase 9) |
| DOC-003 | README: Crash Recovery Protocol | PDF | README §3: what survives, the recovery rule, mid-transition table, verification and drills | doc, review | 8, 9 | IMPLEMENTED |
| DOC-004 | README: Assumptions / Questions / Requirement Issues | PDF | README §4 | doc | ongoing | IMPLEMENTED — backend assumptions complete; frontend assumptions added in later phases |
| DOC-005 | README: Implementation Status & Next Steps | PDF | README §5 (status table, backend and console quality gates, known limitations, remaining items, next steps) | doc | 1–14 | IMPLEMENTED |
| DOC-006 | README: AI / Tool Usage | PDF | README §6 (tool, how the work was controlled and validated, where the AI was wrong and how it was caught) | doc | 1–14 | IMPLEMENTED |
| DOC-007 | Remaining items documented (partial submission) | PDF | README §5 "Remaining items (not implemented)" with reasons, plus known limitations | doc | 14 | IMPLEMENTED |
| DOC-008 | Requirements, decisions and progress documentation | MI | `docs/requirements.md`, `docs/engineering-decisions.md` (ED-001…ED-096, tracked); progress log kept locally by the owner | review | 1–14 | IMPLEMENTED |

## Infrastructure (INF)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| INF-001 | Compose runs postgres, backend, frontend | MI | `compose.yaml` (+ one-shot `migrate` service from Phase 2) | D | 1, 2 | IMPLEMENTED — Docker-verified in Phases 1 and 2 |
| INF-002 | Persistent PostgreSQL named volume | MI | `postgres-data` at `/var/lib/postgresql/data` | D (recreate + data survives) | 1 | IMPLEMENTED — Docker-verified (Phases 1 and 2) |
| INF-003 | Health checks + startup ordering | MI | pg_isready, Node fetch probes, `depends_on: service_healthy` / `service_completed_successfully` (migrate) | D | 1, 2 | IMPLEMENTED — Docker-verified |
| INF-004 | Env templates; no secrets committed | MI | `.env.example` ×3, `.gitignore` | review | 1 | IMPLEMENTED |
| INF-005 | Separate `factory_traffic_test` DB + destructive-op guard | MI | Init SQL (Phase 1); `tests/support/test-database-guard.ts`: name must end in `_test`, differ from `DATABASE_URL`, and `current_database()` re-checked after connecting (ED-037) | U: `tests/unit/support/test-database-guard.test.ts`; I; manual run against dev URL aborted | 1, 2 | AUTOMATED_TEST_VERIFIED |
| INF-006 | Non-root containers, graceful shutdown | MI | `USER node`, SIGTERM handler (HTTP close + database pool `$disconnect`), `init: true` | D | 1, 2 | IMPLEMENTED — Docker-verified (exit 0) |
| INF-007 | Node 24 LTS consistent host/containers | MI | `.nvmrc`, `engines`, pinned image (ED-023) | review | 1 | IMPLEMENTED |
| INF-008 | Exact pins + committed lockfiles, clean peers | MI | ED-025, ED-032, ED-075 | `npm ci`, `npm ls`, `npm audit` | 1, 2, 9 | IMPLEMENTED — clean `npm ci`, `npm ls` OK, 0 audit findings (Phase 9) |

## Frontend (UI)
| ID | Requirement | Src | Phase | Status |
|---|---|---|---|---|
| UI-001 | Operator console (Next.js) | PDF | 10 | AUTOMATED_TEST_VERIFIED — console shell (Next.js 16, TanStack Query, shadcn/ui-style components) with typed API client; frontend unit tests; checked live in a browser against the backend (ED-080..084) |
| UI-002 | Intersection view: desired vs actual signals | PDF | 11 | AUTOMATED_TEST_VERIFIED — animated SVG crossroads: lamps = confirmed (actual), marker = commanded (desired), UNKNOWN drawn as "?" never as a colour; per-approach table (`tests/junction-live-view.test.tsx`; live check with real traffic, emergency and fault) |
| UI-003 | Queue counts | PDF | 11 | AUTOMATED_TEST_VERIFIED — per direction (graphic chips + table), emergency vehicles marked (`tests/junction-live-view.test.tsx`; live check) |
| UI-004 | Active mode (AUTOMATIC/MANUAL/EMERGENCY/DEGRADED) | PDF | 11 | AUTOMATED_TEST_VERIFIED — mode badge plus banners explaining fail-safe (fault reason), emergency preemption / held by fault, manual override with expiry (`tests/junction-live-view.test.tsx`; live check of all four modes) |
| UI-005 | Controller status | PDF | 11 | AUTOMATED_TEST_VERIFIED — controller and sync badges, offline banner, pending command with ACK-deadline countdown (server clock) (`tests/junction-live-view.test.tsx`; live check) |
| UI-006 | Live updates without reload (polling) | PDF | 11 | AUTOMATED_TEST_VERIFIED — snapshot polled every 1 s (TanStack Query), paused in hidden tabs; stale data marked out of date (live check incl. backend outage) |
| UI-007 | Trigger arrivals / clearances | PDF | 12 | AUTOMATED_TEST_VERIFIED — Traffic panel: approach + type, arrival (seq 1) / clearance (seq 2) with unique ids and server-clock timestamps; remembered vehicles per junction; clear by id (`tests/control-panels.test.tsx`, `tests/console-actions.test.ts`; live check) |
| UI-008 | Trigger emergency vehicles | PDF | 12 | AUTOMATED_TEST_VERIFIED — dedicated "Emergency vehicle arrives" button (`tests/control-panels.test.tsx`; live: preemption shown) |
| UI-009 | Manual override controls | PDF | 12 | AUTOMATED_TEST_VERIFIED — hold NS / EW green with duration, return to automatic / reset fault; 409 refusals in operator words (`tests/console-actions.test.ts`; live: EMERGENCY_ACTIVE refusal, fault resets) |
| UI-010 | Controller ACK/NACK/OFFLINE controls | PDF | 12 | AUTOMATED_TEST_VERIFIED — online/offline, auto/manual acknowledge, ACK/NACK of the pending command (view polls every 250 ms in manual mode), one-shot NACK / no response / misreport (`tests/control-panels.test.tsx`; live: ACK, NACK, offline, misreport each checked) |
| UI-011 | Concurrent Stress Test (4–5 real parallel requests) | PDF | 12 | AUTOMATED_TEST_VERIFIED — 1 click fires 5 parallel requests (truck, emergency, manual override, duplicate truck event, forklift); per-request results + verdict (dedup, queue +3, emergency priority in either order, serving emergency, no conflict and legal transitions over 10 s of sampling) (`tests/stress-test.test.ts`; live: 2 runs passed, all 5 started within 1.3 ms) |
| UI-012 | Audit view filtered by type/direction/mode | PDF | 13 | AUTOMATED_TEST_VERIFIED — "Audit history" tab (`/junctions/[id]/history`): server-side filters (25 event types grouped, direction, mode, time range) kept in the URL, plain-word summaries, expandable details, keyset "Load older", 3 s auto-refresh (`tests/history.test.tsx`, contract test of every named type against the backend source; live: counts equal the database — 187 rows, 10 faults, 5 East+Emergency) |
| UI-013 | Switch junctions | PDF | 10 | AUTOMATED_TEST_VERIFIED — header switcher; selection in the URL (`/junctions/[id]`), survives reload; unknown or invalid id shows "not found" (`tests/junction-switcher.test.tsx`; live check) |
| UI-014 | Create junction via form | PDF | 10 | AUTOMATED_TEST_VERIFIED — React Hook Form + Zod with the backend's rules (safety minimums), timings in seconds sent as ms, server 409/400 mapped onto fields, switches to the new junction (`tests/create-junction-form.test.tsx`; live check) |
| UI-015 | Loading, disabled states, error banners | PDF | 10–13 | AUTOMATED_TEST_VERIFIED — skeletons, "Loading junctions…", disabled in-flight/inapplicable controls, refusals vs errors with request id, auto-fading results, stale data faded and marked, empty/filtered-empty states (ED-083, ED-088, ED-091, ED-094) |
| UI-016 | Clean, responsive | PDF | 10–13 | AUTOMATED_TEST_VERIFIED — control-room palette, gentle gradients, Framer Motion throughout (respects reduced motion); live view and controls checked at 375 px (no overflow); history table scrolls horizontally on narrow screens |

## Status summary (submission, 2026-12-07)

| Status | Requirements |
|---|---|
| `AUTOMATED_TEST_VERIFIED` | 101 |
| `IMPLEMENTED` | 20 |
| `NOT_STARTED` | 1 |
| **Total** | **122** |

The only requirement not started is ARC-007 (MQTT transport), which is optional in the assessment. No requirement is marked `MANUALLY_VERIFIED`: that status is reserved for checks the project owner has confirmed.
