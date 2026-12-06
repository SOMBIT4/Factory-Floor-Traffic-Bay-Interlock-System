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
| ARC-001 | REST transport layer | PDF | `backend/src/api/` (routes, validators, serializers, middleware); no business logic | I | 2 | AUTOMATED_TEST_VERIFIED — junction + health routes (Phase 2); further routes per phase |
| ARC-002 | Framework-agnostic domain, testable without HTTP/browser | PDF | `src/domain/` (junction, safety, control): pure and deterministic; import rule + determinism rule (no clock, randomness or timers) | A: `tests/architecture/domain-boundaries.test.ts`; U; P | 1–3 | AUTOMATED_TEST_VERIFIED |
| ARC-003 | Junction state + audit persist across restarts | PDF | PostgreSQL 17 + Prisma 7 (`junctions`, `junction_states`, `audit_logs`) | D (container recreate); R (Phase 8) | 2, 8 | IN_PROGRESS — persistence implemented and survives container recreation (Phase 2); crash recovery Phase 8 |
| ARC-004 | Controller adapter simulating PLCs | PDF | `infrastructure/controller-adapter/` | U, I | 5 | NOT_STARTED |
| ARC-005 | No hardcoded Junction A | PDF | Junction id always a parameter; `JUNCTION_A` named only in `prisma/seed.ts` | I, review | all | IN_PROGRESS — holds for Phase 2 code; re-checked every phase |
| ARC-006 | Modular monolith, backend/ + frontend/ | MI | Monorepo skeleton | review | 1 | IMPLEMENTED |
| ARC-007 | MQTT transport | OPT | Not planned (needs approval) | – | – | NOT_STARTED |

## Safety invariants (SAF)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| SAF-001 | NS and EW never GREEN simultaneously | PDF | Aspect enum (conflict unrepresentable) + kernel + report classifier (ED-001/002/040) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts` | 3 | AUTOMATED_TEST_VERIFIED — domain level; re-verified end-to-end with the controller (Phase 5) |
| SAF-002 | GREEN→YELLOW(≥5s)→ALL_RED(≥2s)→GREEN | PDF | Transition graph + clearance holds in the kernel (ED-003/004/041) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts`; `npm run simulate` | 3, 5 | IN_PROGRESS — domain verified (unit, property, mutation check); timers/controller wiring Phase 5 |
| SAF-003 | No direct GREEN→GREEN | PDF | Edge absent from graph (ED-041) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts` | 3 | AUTOMATED_TEST_VERIFIED — domain level |
| SAF-004 | Clients submit intents only | PDF | No colour-write endpoint | I, review | 4–7 | NOT_STARTED |
| SAF-005 | Separate desired_state and actual_state | PDF | goal / desired / actual in `JunctionControlState`; derived sync status (ED-007/043/044) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts`; I (Phase 2 columns) | 3, 5 | IN_PROGRESS — domain verified; persistence of new fields Phase 5 |
| SAF-006 | Divergence / timeout → DEGRADED / FAIL_SAFE | PDF | Reducer faults: ACK timeout, NACK, OFFLINE, report conflict/mismatch/invalid (ED-005/015/045) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts` | 3, 5 | IN_PROGRESS — domain verified; controller wiring Phase 5 |
| SAF-007 | Clearance holds start at confirmed execution | MI | `actualSince` = ACK receipt; kernel measures holds from it (ED-004) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts` | 3, 5 | IN_PROGRESS — domain verified; Phase 5 wiring |
| SAF-008 | Validate controller-reported states | MI | `classifyReportedSignals` (VALID / CONFLICT / INVALID); mismatches are faults (ED-045) | U: `tests/unit/domain/signals.test.ts`, state machine; P | 3, 5 | IN_PROGRESS — domain verified; ACK endpoint Phase 5 |
| SAF-009 | No new GREEN while actual unknown / degraded | MI | Kernel preconditions (ED-041) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts` | 3, 5 | AUTOMATED_TEST_VERIFIED — domain level |
| SAF-010 | Emergency/manual/retries/concurrency never bypass clearance | PDF, MI | Single kernel path: every command is a planner step authorized by `authorize()`; sources only set goals (ED-042) | U: `tests/unit/domain/*`; P: `tests/property/safety-invariants.property.test.ts` | 3, 7 | IN_PROGRESS — single path in place; emergency/manual sources Phase 7 |

## Telemetry (TEL)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| TEL-001 | `POST /api/telemetry/events` | PDF | `telemetry.routes.ts` → IngestTelemetryEvent (executor + one transaction) | I: `tests/integration/telemetry.test.ts`; C: `tests/concurrency/telemetry-ingestion.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-002 | VEHICLE_ARRIVED / VEHICLE_CLEARED | PDF | Zod enum + domain rules (`vehicle-presence.ts`) | U, I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-003 | event_id, vehicle_id, vehicle_type, sequence_no, timestamp | PDF | `TelemetryEventRequestSchema` (ED-008, ED-053) | I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| TEL-004 | Priority EMERGENCY > TRUCK > FORKLIFT > EMPLOYEE_VEHICLE | PDF | `priorityRank` / `compareVehiclePriority`; emergency counted separately in queues | U; I | 4, 6 | IN_PROGRESS — order and emergency count done; scheduling points Phase 6 |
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
| SCH-001 | Score by queue, priority, wait, starvation | PDF | ED-012 | U | 6 | NOT_STARTED |
| SCH-002 | Formula documented | PDF | README §2 | doc | 6 | NOT_STARTED |
| SCH-003 | Deterministic decisions | PDF | Pure reducer, injected time and ids, determinism lint rule (ED-046) | A; P (replay determinism) | 3, 6 | IN_PROGRESS — state machine deterministic; scheduler Phase 6 |
| SCH-004 | No blocking sleep; non-blocking timers | PDF | Domain returns `SCHEDULE_WAKEUP` effects; timers forbidden in domain (ED-046); TimerService Phase 5 | A, review | 3, 5–6 | IN_PROGRESS |
| SCH-005 | Min/max green + hysteresis | ENG | ED-012 | U | 6 | NOT_STARTED |
| SCH-006 | Stale/duplicate timer callbacks harmless | MI | ED-017 | U, C | 5–6 | NOT_STARTED |

## Emergency and manual (EMG / MAN)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| EMG-001 | Emergency triggers safe transition to its direction | PDF | ED-013 | U, I, E | 7 | NOT_STARTED |
| EMG-002 | Policy: emergency during MANUAL | PDF | ED-013 | U, I | 7 | NOT_STARTED |
| EMG-003 | Multiple / conflicting emergencies | MI, ENG | FIFO by oldest emergency | U | 7 | NOT_STARTED |
| EMG-004 | Return to correct mode afterwards | ENG | ED-013 | U, I | 7 | NOT_STARTED |
| EMG-005 | Emergency never overrides a fault | MI | ED-013 | U, I | 7 | NOT_STARTED |
| MAN-001 | `POST /api/junctions/:id/commands` | PDF | Route → SubmitOperatorCommand | I | 7 | NOT_STARTED |
| MAN-002 | MANUAL_GREEN_REQUEST | PDF | ED-014 | U, I | 7 | NOT_STARTED |
| MAN-003 | RETURN_TO_AUTOMATIC | PDF | ED-014 | U, I | 7 | NOT_STARTED |
| MAN-004 | Conflicting operator command policy | PDF | ED-014 | U, C | 7 | NOT_STARTED |
| MAN-005 | Manual override expiration policy | PDF | Persisted expiry + tick | U, R | 7 | NOT_STARTED |
| MAN-006 | Command idempotency by command_id | ENG | operator_commands table | I | 7 | NOT_STARTED |

## Concurrency (CON)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| CON-001 | Events ms apart never corrupt state | PDF | Executor + transaction + conditional update + derived queues (ED-017, ED-051) | C: `tests/concurrency/telemetry-ingestion.test.ts`; mutation check | 4 | AUTOMATED_TEST_VERIFIED — for telemetry; controller/timers Phase 5 |
| CON-002 | Strategy documented | PDF | README §1 | doc | 4 | IMPLEMENTED |
| CON-003 | Junctions process independently | MI | Executor keyed by junction | U: `tests/unit/infrastructure/junction-executor.test.ts`; C: `tests/concurrency/telemetry-ingestion.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| CON-004 | Telemetry, commands, acks, timers share protection | MI | `JunctionExecutor.run()` (one instance per process) | C | 4–7 | IN_PROGRESS — telemetry uses it; acks/timers Phase 5, commands Phase 7 |
| CON-005 | No lost commands between commit and dispatch | MI | Transactional outbox | I, R | 5 | NOT_STARTED |
| CON-006 | Single-instance scope documented | MI | README §1 (ED-052) | doc | 4 | IMPLEMENTED |
| CON-007 | Real parallel HTTP tests | MI | Listening server + `fetch` + Promise.all | C: `tests/concurrency/telemetry-ingestion.test.ts`; `tests/concurrency/junction-creation.test.ts`; `npm run telemetry:burst` | 4–9 | IN_PROGRESS — telemetry and junction creation covered |

## Controller simulation (CTL)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| CTL-001 | `POST /api/controller/ack` | PDF | Route → HandleControllerFeedback | I | 5 | NOT_STARTED |
| CTL-002 | ACK (= executed) | PDF | ED-015 | U, I | 5 | NOT_STARTED |
| CTL-003 | NACK | PDF | → DEGRADED | U, I | 5 | NOT_STARTED |
| CTL-004 | OFFLINE | PDF | → DEGRADED, actual UNKNOWN | U, I | 5 | NOT_STARTED |
| CTL-005 | Delayed ACK | PDF | `delay_ms` via timer | I | 5 | NOT_STARTED |
| CTL-006 | Correlate by command_id + junction_id | MI | ED-015 | U, I | 5 | NOT_STARTED |
| CTL-007 | Ack timeout → DEGRADED | PDF | Persisted deadline | U, I, R | 5 | NOT_STARTED |
| CTL-008 | Duplicate/stale/late/unknown/wrong-junction acks | MI | ED-015 | U, I | 5 | NOT_STARTED |
| CTL-009 | Reconnect and reconciliation | MI | ONLINE feedback + ED-016 | U, I | 5 | NOT_STARTED |
| CTL-010 | Auto-ACK mode + failure controls | MI | Simulator endpoint | I, M | 5 | NOT_STARTED |

## Junctions, audit, recovery (JUN / AUD / REC)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| JUN-001 | `POST /api/junctions` create/configure | PDF | ED-022, ED-031; CreateJunction use case; defaults + ranges; atomic junction + state + audit | U, I, C | 2 | AUTOMATED_TEST_VERIFIED |
| JUN-002 | `GET /api/junctions`, `GET /api/junctions/:id` | MI | Summary list (byte-ordered ids) + snapshot read model (ED-033) | I | 2 | AUTOMATED_TEST_VERIFIED |
| JUN-003 | Seed Junction A | MI | Idempotent `prisma/seed.ts` via CreateJunction; run by Compose `migrate` (ED-034) | I: `tests/integration/seed.test.ts`; D | 2 | AUTOMATED_TEST_VERIFIED |
| JUN-004 | Per-junction isolation | PDF | Junction-keyed data and executor | C: `tests/concurrency/telemetry-ingestion.test.ts` | 4–8 | IN_PROGRESS — data and executor isolated; timers Phase 5 |
| AUD-001 | `GET /api/junctions/:id/history` | PDF | Keyset pagination on audit id (ED-054) | I: `tests/integration/history.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| AUD-002 | Filter by event type, direction, mode | PDF | Query params + indexes | I: `tests/integration/history.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| AUD-003 | Immutable audit log | PDF | ED-019: statement-level triggers reject UPDATE/DELETE/TRUNCATE on `audit_logs` (and `telemetry_events`, ED-055); no modify API | I: `tests/integration/audit-immutability.test.ts`, `telemetry.test.ts` | 2, 4 | AUTOMATED_TEST_VERIFIED |
| AUD-004 | Audit survives restarts | PDF | PostgreSQL | R | 8 | NOT_STARTED |
| AUD-005 | Time range + pagination | MI | from (inclusive) / to (exclusive) / limit / cursor | I: `tests/integration/history.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| AUD-006 | Records explain why | MI | Telemetry audit details (outcome, sequence, waited_ms, mismatches); domain `RECORD` effects for signals | U; I | 3–8 | IN_PROGRESS — telemetry done; signal records persisted from Phase 5 |
| REC-001 | Persist mode, queues, audit | PDF | Tables + columns; queues derived from persisted vehicle presence | R | 2–8 | IN_PROGRESS — mode, desired/actual, vehicle presence (queues), audit persisted; restart drill Phase 8 |
| REC-002 | README: mid-transition crash design | PDF | README §3 | doc | 8 | NOT_STARTED |
| REC-003 | Persist desired/actual/pending/timestamps/expiry/dedup | MI | junction_states etc. | R | 3–8 | NOT_STARTED |
| REC-004 | Startup recovery (conservative descent) | MI, ENG | ED-018 | U, R | 8 | NOT_STARTED |
| REC-005 | Docker restart verified | MI | Restart drill | M, D | 8–9 | NOT_STARTED |

## API and documentation (API / DOC)
| ID | Requirement | Src | Implementation | Tests | Phase | Status |
|---|---|---|---|---|---|---|
| API-001 | `GET /api/health` | MI | 200 `{status:"ok",checks:{database:"up"}}`; 503 when the database is unreachable (2 s probe timeout); used by the Docker health check | I: `tests/integration/health.test.ts`; D | 1, 2 | AUTOMATED_TEST_VERIFIED |
| API-002 | `GET /api/junctions` | MI | `junction.routes.ts` | I | 2 | AUTOMATED_TEST_VERIFIED |
| API-003 | `POST /api/junctions` | PDF | `junction.routes.ts`; 201 + Location; 400/409/413/415/503 | I, C | 2 | AUTOMATED_TEST_VERIFIED |
| API-004 | `GET /api/junctions/:id` | MI | `junction.routes.ts`; 400 malformed id, 404 unknown | I | 2 | AUTOMATED_TEST_VERIFIED |
| API-005 | `POST /api/telemetry/events` | PDF | – | I: `tests/integration/telemetry.test.ts` | 4 | AUTOMATED_TEST_VERIFIED |
| API-006 | `POST /api/junctions/:id/commands` | PDF | – | I | 7 | NOT_STARTED |
| API-007 | `POST /api/controller/ack` | PDF | – | I | 5 | NOT_STARTED |
| API-008 | `GET /api/junctions/:id/history` | PDF | – | I | 4 | AUTOMATED_TEST_VERIFIED |
| API-009 | Swagger UI `/api-docs`, JSON `/api-docs.json` from Zod | MI | `@asteasolutions/zod-to-openapi` (OpenAPI 3.1) from the validation schemas (ED-035) | I: `tests/integration/openapi.test.ts`; M | 2 | AUTOMATED_TEST_VERIFIED — Swagger UI "Try it out" also checked in a browser |
| API-010 | Exported OpenAPI as API docs deliverable | PDF | `npm run openapi:export` → `docs/api/openapi.json`; drift test | I | 2, 14 | IN_PROGRESS — exported and kept in sync from Phase 2; final at submission |
| API-011 | Consistent error envelope, no stack traces | MI | `{error:{code,message,details?,request_id}}`; 404/400/413/415/409/503/500 (ED-036) | U: `tests/unit/api/error-handling.test.ts`; I | 2 | AUTOMATED_TEST_VERIFIED |
| DOC-001 | README: Architecture & Concurrency Strategy | PDF | README §1 | doc | 4+ | IN_PROGRESS — section present, planned design only |
| DOC-002 | README: Scheduling & State Machine | PDF | README §2 | doc | 6+ | IN_PROGRESS — section present, planned design only |
| DOC-003 | README: Crash Recovery Protocol | PDF | README §3 | doc | 8 | IN_PROGRESS — section present, planned design only |
| DOC-004 | README: Assumptions / Questions / Requirement Issues | PDF | README §4 | doc | ongoing | IN_PROGRESS |
| DOC-005 | README: Implementation Status & Next Steps | PDF | README §5 | doc | ongoing | IN_PROGRESS |
| DOC-006 | README: AI / Tool Usage | PDF | README §6 | doc | ongoing | IN_PROGRESS |
| DOC-007 | Remaining items documented (partial submission) | PDF | README §5 | doc | 14 | NOT_STARTED |
| DOC-008 | Requirements, decisions and progress documentation | MI | `docs/requirements.md`, `docs/engineering-decisions.md` (tracked); progress log kept locally by the owner | review | 1+ | IN_PROGRESS — maintained every phase |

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
| INF-008 | Exact pins + committed lockfiles, clean peers | MI | ED-025, ED-032 | `npm ls`, `npm audit` | 1, 2 | IMPLEMENTED — 0 audit findings (Phase 2) |

## Frontend (UI)
| ID | Requirement | Src | Phase | Status |
|---|---|---|---|---|
| UI-001 | Operator console (Next.js) | PDF | 10 | NOT_STARTED — Phase 1 created only the initialization screen |
| UI-002 | Intersection view: desired vs actual signals | PDF | 11 | NOT_STARTED |
| UI-003 | Queue counts | PDF | 11 | NOT_STARTED |
| UI-004 | Active mode (AUTOMATIC/MANUAL/EMERGENCY/DEGRADED) | PDF | 11 | NOT_STARTED |
| UI-005 | Controller status | PDF | 11 | NOT_STARTED |
| UI-006 | Live updates without reload (polling) | PDF | 11 | NOT_STARTED |
| UI-007 | Trigger arrivals / clearances | PDF | 12 | NOT_STARTED |
| UI-008 | Trigger emergency vehicles | PDF | 12 | NOT_STARTED |
| UI-009 | Manual override controls | PDF | 12 | NOT_STARTED |
| UI-010 | Controller ACK/NACK/OFFLINE controls | PDF | 12 | NOT_STARTED |
| UI-011 | Concurrent Stress Test (4–5 real parallel requests) | PDF | 12 | NOT_STARTED |
| UI-012 | Audit view filtered by type/direction/mode | PDF | 13 | NOT_STARTED |
| UI-013 | Switch junctions | PDF | 11 | NOT_STARTED |
| UI-014 | Create junction via form | PDF | 11 | NOT_STARTED |
| UI-015 | Loading, disabled states, error banners | PDF | 11–13 | NOT_STARTED |
| UI-016 | Clean, responsive | PDF | 11–13 | NOT_STARTED |
