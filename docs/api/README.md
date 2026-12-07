# API documentation

The backend's REST API is described by an **OpenAPI 3.1** document generated from the same Zod
schemas that validate every request and response. It cannot drift from the implementation: a
test fails if `openapi.json` is out of date, and another test checks that every error code the
backend can return is documented.

| What | Where |
|---|---|
| Interactive docs (Swagger UI, "Try it out") | <http://localhost:4000/api-docs> |
| Live OpenAPI JSON | <http://localhost:4000/api-docs.json> |
| Exported OpenAPI file (this folder) | [`openapi.json`](openapi.json), regenerated with `npm run openapi:export` in `backend/` |

**Postman / Insomnia / Bruno:** import `openapi.json` directly (Postman: *Import → File*). Every
endpoint, schema and example is included, so no separate collection file is needed.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Health incl. database readiness (200, or 503 when the database is down) |
| GET | `/api/junctions` | List junctions (summary) |
| POST | `/api/junctions` | Create and configure a junction |
| GET | `/api/junctions/{junctionId}` | Live snapshot: desired vs actual signals, queues, mode, controller, scheduling |
| GET | `/api/junctions/{junctionId}/history` | Audit history, filterable by `event_type`, `direction`, `mode`, `from`, `to`; keyset `cursor` |
| POST | `/api/telemetry/events` | Vehicle arrival / clearance (idempotent by `event_id`, out-of-order safe) |
| POST | `/api/junctions/{junctionId}/commands` | Operator intent: `MANUAL_GREEN_REQUEST` or `RETURN_TO_AUTOMATIC` (idempotent by `command_id`) |
| POST | `/api/controller/ack` | Controller feedback: `ACK`, `NACK`, `OFFLINE`, `ONLINE` |
| GET | `/api/controller/simulator/{junctionId}` | Simulated controller settings and recent commands |
| PUT | `/api/controller/simulator/{junctionId}` | Configure the simulator: `AUTO_ACK` / `MANUAL_ACK`, online, one-shot failure |

Clients only ever submit **intents**. No endpoint sets a signal colour, and there is no endpoint
that edits or deletes history.

Errors always use one envelope, never a stack trace or SQL:

```json
{ "error": { "code": "EMERGENCY_ACTIVE", "message": "An emergency vehicle has priority", "request_id": "…" } }
```

## Example flow (curl)

The examples use `bash` syntax (Git Bash, WSL, macOS, Linux). In Windows PowerShell, use
Swagger UI or an imported collection instead. Every `event_id` / `command_id` must be new; a
repeat returns the stored result with `"duplicate": true`.

`timestamp` is the device's clock, in **UTC** (`Z`). It is stored for audit only (waiting time
is measured from the server's receive time), so any past time works. A timestamp more than 60 s
*ahead* of the server is rejected with 400 `VALIDATION_ERROR`.

```bash
API=http://localhost:4000

# 1. Create a junction (defaults: yellow 5 s, all-red 2 s, min green 10 s, max green 60 s)
curl -s -X POST $API/api/junctions -H 'Content-Type: application/json' \
  -d '{"junction_id":"DEMO_1","name":"Demo junction"}'

# 2. A truck arrives from the North: the scheduler turns North-South green
curl -s -X POST $API/api/telemetry/events -H 'Content-Type: application/json' -d '{
  "event_id":"demo-e1","event_type":"VEHICLE_ARRIVED","junction_id":"DEMO_1",
  "vehicle_id":"TRUCK-1","vehicle_type":"TRUCK","direction":"NORTH",
  "sequence_no":1,"timestamp":"2026-01-01T00:00:00.000Z"}'

# 3. An emergency vehicle from the East: preemption via yellow and all-red
curl -s -X POST $API/api/telemetry/events -H 'Content-Type: application/json' -d '{
  "event_id":"demo-e2","event_type":"VEHICLE_ARRIVED","junction_id":"DEMO_1",
  "vehicle_id":"AMB-1","vehicle_type":"EMERGENCY","direction":"EAST",
  "sequence_no":1,"timestamp":"2026-01-01T00:00:00.000Z"}'

# 4. A manual override during the emergency is refused (409 EMERGENCY_ACTIVE)
curl -s -X POST $API/api/junctions/DEMO_1/commands -H 'Content-Type: application/json' \
  -d '{"command_id":"demo-c1","type":"MANUAL_GREEN_REQUEST","direction":"NORTH","duration_seconds":60,"operator_id":"demo"}'

# 5. Watch the junction: desired vs actual, pending command, queues, mode
curl -s $API/api/junctions/DEMO_1

# 6. The emergency vehicle leaves (clearance needs a higher sequence_no than the arrival)
curl -s -X POST $API/api/telemetry/events -H 'Content-Type: application/json' -d '{
  "event_id":"demo-e3","event_type":"VEHICLE_CLEARED","junction_id":"DEMO_1",
  "vehicle_id":"AMB-1","vehicle_type":"EMERGENCY","direction":"EAST",
  "sequence_no":2,"timestamp":"2026-01-01T00:00:30.000Z"}'

# 7. Controller fault: the simulator goes offline -> DEGRADED, fail-safe descent
curl -s -X PUT $API/api/controller/simulator/DEMO_1 -H 'Content-Type: application/json' \
  -d '{"online":false}'

# 8. Recover: back online, wait until all-red is confirmed, then reset the fault
curl -s -X PUT $API/api/controller/simulator/DEMO_1 -H 'Content-Type: application/json' \
  -d '{"online":true}'
sleep 3
curl -s -X POST $API/api/junctions/DEMO_1/commands -H 'Content-Type: application/json' \
  -d '{"command_id":"demo-c2","type":"RETURN_TO_AUTOMATIC","operator_id":"demo"}'

# 9. Play the PLC yourself: manual acknowledgement, then ACK the pending command within 3 s
curl -s -X PUT $API/api/controller/simulator/DEMO_1 -H 'Content-Type: application/json' \
  -d '{"mode":"MANUAL_ACK"}'
#    take pending_command.command_id from GET /api/junctions/DEMO_1, then:
#    curl -s -X POST $API/api/controller/ack -H 'Content-Type: application/json' \
#      -d '{"junction_id":"DEMO_1","command_id":"<id>","status":"ACK"}'

# 10. Audit history: only fault detections, newest first
curl -s "$API/api/junctions/DEMO_1/history?event_type=FAULT_DETECTED&limit=20"
```

The same actions are available as buttons in the operator console (<http://localhost:3000>):
Traffic, Operator and Controller panels, the 1-click concurrent stress test, and the Audit
history tab.
