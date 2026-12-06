-- CreateEnum
CREATE TYPE "TelemetryEventType" AS ENUM ('VEHICLE_ARRIVED', 'VEHICLE_CLEARED');

-- CreateEnum
CREATE TYPE "VehicleType" AS ENUM ('EMERGENCY', 'TRUCK', 'FORKLIFT', 'EMPLOYEE_VEHICLE');

-- CreateEnum
CREATE TYPE "VehicleStatus" AS ENUM ('ACTIVE', 'CLEARED');

-- CreateEnum
CREATE TYPE "TelemetryOutcome" AS ENUM ('ARRIVAL_RECORDED', 'CLEARANCE_RECORDED', 'CLEARED_WITHOUT_ARRIVAL', 'ALREADY_ACTIVE', 'ALREADY_CLEARED', 'IGNORED_STALE', 'VEHICLE_STATE_CONFLICT');

-- CreateTable
CREATE TABLE "telemetry_events" (
    "event_id" VARCHAR(128) COLLATE "C" NOT NULL,
    "junction_id" VARCHAR(32) COLLATE "C" NOT NULL,
    "vehicle_id" VARCHAR(64) COLLATE "C" NOT NULL,
    "event_type" "TelemetryEventType" NOT NULL,
    "vehicle_type" "VehicleType" NOT NULL,
    "direction" "Direction" NOT NULL,
    "sequence_no" BIGINT NOT NULL,
    "device_timestamp" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL,
    "payload_hash" CHAR(64) NOT NULL,
    "outcome" "TelemetryOutcome" NOT NULL,
    "outcome_details" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "telemetry_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "junction_id" VARCHAR(32) COLLATE "C" NOT NULL,
    "vehicle_id" VARCHAR(64) COLLATE "C" NOT NULL,
    "vehicle_type" "VehicleType" NOT NULL,
    "direction" "Direction" NOT NULL,
    "status" "VehicleStatus" NOT NULL,
    "last_sequence_no" BIGINT NOT NULL,
    "arrived_at" TIMESTAMPTZ(3),
    "cleared_at" TIMESTAMPTZ(3),
    "last_event_id" VARCHAR(128) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("junction_id","vehicle_id")
);

-- CreateIndex
CREATE INDEX "telemetry_events_junction_vehicle_idx" ON "telemetry_events"("junction_id", "vehicle_id");

-- CreateIndex
CREATE INDEX "telemetry_events_junction_received_idx" ON "telemetry_events"("junction_id", "received_at");

-- CreateIndex
CREATE INDEX "vehicles_queue_idx" ON "vehicles"("junction_id", "status", "direction", "arrived_at");

-- AddForeignKey
ALTER TABLE "telemetry_events" ADD CONSTRAINT "telemetry_events_junction_id_fkey" FOREIGN KEY ("junction_id") REFERENCES "junctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_junction_id_fkey" FOREIGN KEY ("junction_id") REFERENCES "junctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand edits to the generated DDL above:
-- * identifier columns use COLLATE "C" (byte order), like the init migration.
--
-- Hand-written constraints (not expressible in the Prisma schema). The API validates the
-- same rules first; these are the last line of defence for any direct write.
-- ---------------------------------------------------------------------------

ALTER TABLE "telemetry_events" ADD CONSTRAINT "telemetry_events_event_id_format_chk"
    CHECK ("event_id" ~ '^[A-Za-z0-9._:-]{1,128}$');

ALTER TABLE "telemetry_events" ADD CONSTRAINT "telemetry_events_vehicle_id_format_chk"
    CHECK ("vehicle_id" ~ '^[A-Za-z0-9._:-]{1,64}$');

ALTER TABLE "telemetry_events" ADD CONSTRAINT "telemetry_events_sequence_no_chk"
    CHECK ("sequence_no" >= 0 AND "sequence_no" <= 9007199254740991);

ALTER TABLE "telemetry_events" ADD CONSTRAINT "telemetry_events_payload_hash_chk"
    CHECK ("payload_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "telemetry_events" ADD CONSTRAINT "telemetry_events_outcome_details_object_chk"
    CHECK (jsonb_typeof("outcome_details") = 'object');

ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_vehicle_id_format_chk"
    CHECK ("vehicle_id" ~ '^[A-Za-z0-9._:-]{1,64}$');

ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_last_sequence_no_chk"
    CHECK ("last_sequence_no" >= 0 AND "last_sequence_no" <= 9007199254740991);

-- An ACTIVE vehicle is waiting in a queue, so its arrival time (wait-time basis) must be known.
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_active_has_arrival_chk"
    CHECK ("status" <> 'ACTIVE' OR "arrived_at" IS NOT NULL);

-- ---------------------------------------------------------------------------
-- Append-only telemetry log (persistent idempotency must not be editable). Same mechanism as
-- audit_logs: statement-level BEFORE triggers reject UPDATE, DELETE and TRUNCATE.
-- ---------------------------------------------------------------------------

CREATE FUNCTION "reject_append_only_modification"() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "telemetry_events_no_update_delete"
    BEFORE UPDATE OR DELETE ON "telemetry_events"
    FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_modification"();

CREATE TRIGGER "telemetry_events_no_truncate"
    BEFORE TRUNCATE ON "telemetry_events"
    FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_modification"();
