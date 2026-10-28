-- A fixed trial is claimed before inference. An unsettled claim is never redispatched.
CREATE TABLE "tool_group_evaluation_trials" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "trial_id" UUID NOT NULL,
    "bank_hash" TEXT NOT NULL,
    "case_id" TEXT NOT NULL,
    "variant_id" TEXT NOT NULL,
    "model_preset" TEXT NOT NULL,
    "repeat" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'started',
    "source_revision" TEXT,
    "journal" JSONB NOT NULL DEFAULT '[]',
    "result" JSONB,
    "failure_code" TEXT,
    "metering_status" TEXT NOT NULL DEFAULT 'not_recorded',
    "invocation_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "usage_event_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    CONSTRAINT "tool_group_evaluation_trials_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tool_group_evaluation_trials_organization_id_fkey" FOREIGN KEY ("organization_id")
      REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tool_group_evaluation_trials_team_id_fkey" FOREIGN KEY ("team_id")
      REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "tool_group_evaluation_trials_repeat_check" CHECK ("repeat" IN (1, 2)),
    CONSTRAINT "tool_group_evaluation_trials_state_check" CHECK ("state" IN ('started', 'completed', 'failed', 'unknown'))
);
CREATE UNIQUE INDEX "tool_group_evaluation_trials_organization_id_team_id_trial_id_key"
  ON "tool_group_evaluation_trials"("organization_id", "team_id", "trial_id");
CREATE INDEX "tool_group_evaluation_trials_owner_started_idx"
  ON "tool_group_evaluation_trials"("organization_id", "team_id", "created_by_user_id", "started_at");
