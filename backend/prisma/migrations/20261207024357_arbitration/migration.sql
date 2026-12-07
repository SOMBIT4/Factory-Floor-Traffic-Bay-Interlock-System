-- CreateEnum
CREATE TYPE "SignalAxis" AS ENUM ('NS', 'EW');

-- CreateEnum
CREATE TYPE "OperatorCommandType" AS ENUM ('MANUAL_GREEN_REQUEST', 'RETURN_TO_AUTOMATIC');

-- AlterTable
ALTER TABLE "junction_states" ADD COLUMN     "emergency_axis" "SignalAxis",
ADD COLUMN     "manual_axis" "SignalAxis",
ADD COLUMN     "manual_command_id" VARCHAR(64),
ADD COLUMN     "manual_expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "manual_operator_id" VARCHAR(64);

-- CreateTable
CREATE TABLE "operator_commands" (
    "command_id" VARCHAR(64) COLLATE "C" NOT NULL,
    "junction_id" VARCHAR(32) COLLATE "C" NOT NULL,
    "type" "OperatorCommandType" NOT NULL,
    "operator_id" VARCHAR(64) NOT NULL,
    "payload_hash" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "operator_commands_pkey" PRIMARY KEY ("command_id")
);

-- CreateIndex
CREATE INDEX "operator_commands_junction_received_idx" ON "operator_commands"("junction_id", "received_at");

-- AddForeignKey
ALTER TABLE "operator_commands" ADD CONSTRAINT "operator_commands_junction_id_fkey" FOREIGN KEY ("junction_id") REFERENCES "junctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand edits: identifier columns use COLLATE "C" (byte order), like earlier migrations.
-- Hand-written constraints (not expressible in the Prisma schema).
-- ---------------------------------------------------------------------------

-- A manual override is all-or-nothing (ED-014).
ALTER TABLE "junction_states" ADD CONSTRAINT "junction_states_manual_override_chk"
    CHECK (
        ("manual_axis" IS NULL AND "manual_expires_at" IS NULL
            AND "manual_command_id" IS NULL AND "manual_operator_id" IS NULL)
        OR
        ("manual_axis" IS NOT NULL AND "manual_expires_at" IS NOT NULL
            AND "manual_command_id" IS NOT NULL AND "manual_operator_id" IS NOT NULL)
    );

-- MANUAL mode always has an override; EMERGENCY mode always has an emergency axis.
ALTER TABLE "junction_states" ADD CONSTRAINT "junction_states_manual_mode_chk"
    CHECK ("mode" <> 'MANUAL' OR "manual_axis" IS NOT NULL);

ALTER TABLE "junction_states" ADD CONSTRAINT "junction_states_emergency_mode_chk"
    CHECK ("mode" <> 'EMERGENCY' OR "emergency_axis" IS NOT NULL);

ALTER TABLE "operator_commands" ADD CONSTRAINT "operator_commands_command_id_format_chk"
    CHECK ("command_id" ~ '^[A-Za-z0-9._:-]{1,64}$');

ALTER TABLE "operator_commands" ADD CONSTRAINT "operator_commands_payload_hash_chk"
    CHECK ("payload_hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "operator_commands" ADD CONSTRAINT "operator_commands_result_object_chk"
    CHECK (jsonb_typeof("result") = 'object');

-- Operator commands are history: append-only, like audit_logs and telemetry_events.
CREATE TRIGGER "operator_commands_no_update_delete"
    BEFORE UPDATE OR DELETE ON "operator_commands"
    FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_modification"();

CREATE TRIGGER "operator_commands_no_truncate"
    BEFORE TRUNCATE ON "operator_commands"
    FOR EACH STATEMENT EXECUTE FUNCTION "reject_append_only_modification"();
