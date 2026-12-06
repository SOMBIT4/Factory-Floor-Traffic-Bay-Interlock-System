-- CreateEnum
CREATE TYPE "GoalSource" AS ENUM ('INITIALIZATION', 'SCHEDULER', 'EMERGENCY', 'MANUAL', 'RECOVERY', 'FAIL_SAFE');

-- CreateEnum
CREATE TYPE "CommandStatus" AS ENUM ('PENDING', 'CONFIRMED', 'NACKED', 'TIMED_OUT', 'ABANDONED', 'FAULTED');

-- AlterTable
ALTER TABLE "junction_states" ADD COLUMN     "goal_aspect" "SignalAspect" NOT NULL DEFAULT 'ALL_RED',
ADD COLUMN     "goal_since" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "goal_source" "GoalSource" NOT NULL DEFAULT 'INITIALIZATION',
ADD COLUMN     "possible_aspects" "SignalAspect"[] DEFAULT ARRAY[]::"SignalAspect"[];

-- CreateTable
CREATE TABLE "controller_commands" (
    "command_id" VARCHAR(64) COLLATE "C" NOT NULL,
    "junction_id" VARCHAR(32) COLLATE "C" NOT NULL,
    "from_aspect" "ObservedAspect" NOT NULL,
    "target_aspect" "SignalAspect" NOT NULL,
    "status" "CommandStatus" NOT NULL DEFAULT 'PENDING',
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "ack_deadline" TIMESTAMPTZ(3) NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "dispatched_at" TIMESTAMPTZ(3),
    "dispatch_attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "controller_commands_pkey" PRIMARY KEY ("command_id")
);

-- CreateIndex
CREATE INDEX "controller_commands_junction_issued_idx" ON "controller_commands"("junction_id", "issued_at");

-- AddForeignKey
ALTER TABLE "controller_commands" ADD CONSTRAINT "controller_commands_junction_id_fkey" FOREIGN KEY ("junction_id") REFERENCES "junctions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand edits: identifier columns use COLLATE "C" (byte order), like earlier migrations.
-- Hand-written constraints (not expressible in the Prisma schema).
-- ---------------------------------------------------------------------------

-- A goal is a resting aspect; yellow is only ever a transition step (ED-040).
ALTER TABLE "junction_states" ADD CONSTRAINT "junction_states_goal_aspect_chk"
    CHECK ("goal_aspect" IN ('ALL_RED', 'NS_GREEN', 'EW_GREEN'));

-- A known actual aspect always has a confirmation time (fail closed, ED-041).
ALTER TABLE "junction_states" ADD CONSTRAINT "junction_states_actual_confirmed_chk"
    CHECK ("actual_aspect" = 'UNKNOWN' OR "actual_since" IS NOT NULL);

ALTER TABLE "controller_commands" ADD CONSTRAINT "controller_commands_deadline_chk"
    CHECK ("ack_deadline" > "issued_at");

ALTER TABLE "controller_commands" ADD CONSTRAINT "controller_commands_resolution_chk"
    CHECK (("status" = 'PENDING') = ("resolved_at" IS NULL));

ALTER TABLE "controller_commands" ADD CONSTRAINT "controller_commands_dispatch_attempts_chk"
    CHECK ("dispatch_attempts" >= 0);

-- At most one unconfirmed command per junction, enforced by the database itself (ED-003, ED-017).
CREATE UNIQUE INDEX "controller_commands_one_pending_per_junction"
    ON "controller_commands" ("junction_id") WHERE "status" = 'PENDING';

-- Outbox sweep: find PENDING commands that were never dispatched, or whose deadline passed.
CREATE INDEX "controller_commands_pending_idx"
    ON "controller_commands" ("ack_deadline") WHERE "status" = 'PENDING';
