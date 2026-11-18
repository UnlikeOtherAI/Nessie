-- Tell a supervisor and the safeguarding review (docs/standards/safeguarding-review.md).

-- CreateEnum
CREATE TYPE "SupervisorConcernKind" AS ENUM ('safety', 'distress', 'guidance', 'rule_workaround');

-- CreateEnum
CREATE TYPE "SafeguardingDecision" AS ENUM ('tell_unaccused_supervisor', 'referred_to_authorities', 'closed_no_action');

-- CreateEnum
CREATE TYPE "SafeguardingCaseEventAction" AS ENUM ('opened', 'raised_again', 'concern_withheld', 'viewed', 'read_conversation', 'decided');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UserAlertKind" ADD VALUE 'supervisor_concern';
ALTER TYPE "UserAlertKind" ADD VALUE 'safeguarding_case';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "safeguarding_reviewer" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "user_alerts" ADD COLUMN     "safeguarding_case_id" UUID,
ADD COLUMN     "supervisor_concern_id" UUID;

-- CreateTable
CREATE TABLE "supervisor_concerns" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "member_user_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "kind" "SupervisorConcernKind" NOT NULL,
    "reason" TEXT NOT NULL,
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supervisor_concerns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "safeguarding_cases" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "member_user_id" UUID NOT NULL,
    "age_band" TEXT,
    "reason" TEXT NOT NULL,
    "opened_by_run_id" UUID NOT NULL,
    "withheld" BOOLEAN NOT NULL DEFAULT true,
    "decision" "SafeguardingDecision",
    "decision_note" TEXT,
    "decided_at" TIMESTAMP(3),
    "decided_by_user_id" UUID,
    "released_at" TIMESTAMP(3),
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "safeguarding_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "safeguarding_case_events" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "action" "SafeguardingCaseEventAction" NOT NULL,
    "actor_user_id" UUID,
    "note" TEXT,
    "run_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "safeguarding_case_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supervision_check_failures" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supervision_check_failures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "supervisor_concerns_run_id_key" ON "supervisor_concerns"("run_id");

-- CreateIndex
CREATE INDEX "supervisor_concerns_thread_id_created_at_idx" ON "supervisor_concerns"("thread_id", "created_at");

-- CreateIndex
CREATE INDEX "safeguarding_cases_thread_id_withheld_idx" ON "safeguarding_cases"("thread_id", "withheld");

-- CreateIndex
CREATE INDEX "safeguarding_cases_decided_at_opened_at_idx" ON "safeguarding_cases"("decided_at", "opened_at");

-- CreateIndex
CREATE INDEX "safeguarding_case_events_case_id_created_at_idx" ON "safeguarding_case_events"("case_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "supervision_check_failures_run_id_key" ON "supervision_check_failures"("run_id");

-- CreateIndex
CREATE INDEX "supervision_check_failures_thread_id_resolved_at_idx" ON "supervision_check_failures"("thread_id", "resolved_at");

-- CreateIndex
CREATE INDEX "supervision_check_failures_created_at_idx" ON "supervision_check_failures"("created_at");

-- CreateIndex
CREATE INDEX "user_alerts_supervisor_concern_id_idx" ON "user_alerts"("supervisor_concern_id");

-- CreateIndex
CREATE INDEX "user_alerts_safeguarding_case_id_idx" ON "user_alerts"("safeguarding_case_id");

-- AddForeignKey
ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_supervisor_concern_id_fkey" FOREIGN KEY ("supervisor_concern_id") REFERENCES "supervisor_concerns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_alerts" ADD CONSTRAINT "user_alerts_safeguarding_case_id_fkey" FOREIGN KEY ("safeguarding_case_id") REFERENCES "safeguarding_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supervisor_concerns" ADD CONSTRAINT "supervisor_concerns_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "safeguarding_cases" ADD CONSTRAINT "safeguarding_cases_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "safeguarding_case_events" ADD CONSTRAINT "safeguarding_case_events_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "safeguarding_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supervision_check_failures" ADD CONSTRAINT "supervision_check_failures_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- At most one open case per conversation: two runs finishing at once open one case.
CREATE UNIQUE INDEX "safeguarding_cases_open_thread_key" ON "safeguarding_cases"("thread_id") WHERE "decided_at" IS NULL;
