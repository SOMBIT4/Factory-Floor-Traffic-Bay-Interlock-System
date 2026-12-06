-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "OperatingMode" AS ENUM ('AUTOMATIC', 'MANUAL', 'EMERGENCY', 'DEGRADED');

-- CreateEnum
CREATE TYPE "SignalAspect" AS ENUM ('ALL_RED', 'NS_GREEN', 'NS_YELLOW', 'EW_GREEN', 'EW_YELLOW');

-- CreateEnum
CREATE TYPE "ObservedAspect" AS ENUM ('UNKNOWN', 'ALL_RED', 'NS_GREEN', 'NS_YELLOW', 'EW_GREEN', 'EW_YELLOW');

-- CreateEnum
CREATE TYPE "ControllerStatus" AS ENUM ('UNKNOWN', 'ONLINE', 'OFFLINE');

-- CreateEnum
CREATE TYPE "SyncStatus" AS ENUM ('UNKNOWN', 'IN_SYNC', 'AWAITING_CONFIRMATION', 'DIVERGED');

-- CreateEnum
CREATE TYPE "Direction" AS ENUM ('NORTH', 'SOUTH', 'EAST', 'WEST');

-- CreateTable
CREATE TABLE "junctions" (
    "id" VARCHAR(32) COLLATE "C" NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "yellow_ms" INTEGER NOT NULL,
    "all_red_ms" INTEGER NOT NULL,
    "min_green_ms" INTEGER NOT NULL,
    "max_green_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "junctions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "junction_states" (
    "junction_id" VARCHAR(32) COLLATE "C" NOT NULL,
    "mode" "OperatingMode" NOT NULL DEFAULT 'AUTOMATIC',
    "desired_aspect" "SignalAspect" NOT NULL DEFAULT 'ALL_RED',
    "desired_since" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actual_aspect" "ObservedAspect" NOT NULL DEFAULT 'UNKNOWN',
    "actual_since" TIMESTAMPTZ(3),
    "controller_status" "ControllerStatus" NOT NULL DEFAULT 'UNKNOWN',
    "sync_status" "SyncStatus" NOT NULL DEFAULT 'UNKNOWN',
    "fault_reason" VARCHAR(500),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "junction_states_pkey" PRIMARY KEY ("junction_id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "junction_id" VARCHAR(32) COLLATE "C",
    "event_type" VARCHAR(64) NOT NULL,
    "actor" VARCHAR(128) NOT NULL,
    "direction" "Direction",
    "mode" "OperatingMode",
    "details" JSONB NOT NULL DEFAULT '{}',
    "request_id" VARCHAR(128),
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_logs_junction_id_idx" ON "audit_logs"("junction_id", "id" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_junction_event_type_idx" ON "audit_logs"("junction_id", "event_type", "id" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_junction_occurred_at_idx" ON "audit_logs"("junction_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "junction_states" ADD CONSTRAINT "junction_states_junction_id_fkey" FOREIGN KEY ("junction_id") REFERENCES "junctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_junction_id_fkey" FOREIGN KEY ("junction_id") REFERENCES "junctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand edits to the generated DDL above:
-- * junction id columns use COLLATE "C" (byte order). Ids are ASCII codes, so ORDER BY id is
--   deterministic and identical in every environment, independent of the server locale.
--
-- Hand-written constraints (not expressible in the Prisma schema).
-- The application validates the same rules first; these CHECKs are the last line
-- of defence so no code path (seed, scripts, future bugs) can store unsafe timings.
-- ---------------------------------------------------------------------------

-- Junction identifiers are readable, immutable codes (ED-022).
ALTER TABLE "junctions" ADD CONSTRAINT "junctions_id_format_chk"
    CHECK ("id" ~ '^[A-Z0-9_-]{2,32}$');

ALTER TABLE "junctions" ADD CONSTRAINT "junctions_name_not_blank_chk"
    CHECK (length(btrim("name")) > 0);

-- Clearance intervals may only be configured upwards from the safety minimums (ED-004).
ALTER TABLE "junctions" ADD CONSTRAINT "junctions_yellow_ms_chk"
    CHECK ("yellow_ms" BETWEEN 5000 AND 30000);

ALTER TABLE "junctions" ADD CONSTRAINT "junctions_all_red_ms_chk"
    CHECK ("all_red_ms" BETWEEN 2000 AND 30000);

ALTER TABLE "junctions" ADD CONSTRAINT "junctions_min_green_ms_chk"
    CHECK ("min_green_ms" BETWEEN 5000 AND 120000);

ALTER TABLE "junctions" ADD CONSTRAINT "junctions_max_green_ms_chk"
    CHECK ("max_green_ms" <= 600000 AND "max_green_ms" >= "min_green_ms");

ALTER TABLE "junction_states" ADD CONSTRAINT "junction_states_revision_chk"
    CHECK ("revision" >= 0);

ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_details_object_chk"
    CHECK (jsonb_typeof("details") = 'object');

-- ---------------------------------------------------------------------------
-- Append-only audit log (ED-019, AUD-003).
-- Statement-level BEFORE triggers reject every UPDATE, DELETE and TRUNCATE, including
-- statements that would match zero rows. Tamper-resistant, not tamper-proof: a database
-- superuser can still disable triggers.
-- ---------------------------------------------------------------------------

CREATE FUNCTION "audit_logs_reject_modification"() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER "audit_logs_no_update_delete"
    BEFORE UPDATE OR DELETE ON "audit_logs"
    FOR EACH STATEMENT EXECUTE FUNCTION "audit_logs_reject_modification"();

CREATE TRIGGER "audit_logs_no_truncate"
    BEFORE TRUNCATE ON "audit_logs"
    FOR EACH STATEMENT EXECUTE FUNCTION "audit_logs_reject_modification"();
