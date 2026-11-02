-- New experiments never alter or reclaim the legacy fixed-selector claims.
CREATE TABLE "tool_group_evaluation_campaigns" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "suite_id" TEXT NOT NULL,
  "bank_hash" TEXT NOT NULL,
  "lineage" JSONB NOT NULL,
  "manifest" JSONB NOT NULL,
  "planned_selectors" JSONB NOT NULL,
  "source_revision" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tool_group_evaluation_campaigns_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tool_group_evaluation_campaigns_suite_check" CHECK ("suite_id" IN ('core-v1', 'heldout-v1')),
  CONSTRAINT "tool_group_evaluation_campaigns_plan_check" CHECK (
    jsonb_typeof("planned_selectors") = 'array' AND jsonb_array_length("planned_selectors") BETWEEN 1 AND 936),
  CONSTRAINT "tool_group_evaluation_campaigns_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tool_group_evaluation_campaigns_team_id_fkey" FOREIGN KEY ("team_id")
    REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "tool_group_evaluation_campaigns_owner_created_idx"
  ON "tool_group_evaluation_campaigns"("organization_id", "team_id", "created_by_user_id", "created_at");
CREATE UNIQUE INDEX "tool_group_evaluation_campaigns_scope_key"
  ON "tool_group_evaluation_campaigns"("id", "organization_id", "team_id", "created_by_user_id");
CREATE TABLE "tool_group_evaluation_attempts" (
  "id" UUID NOT NULL,
  "campaign_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "trial_id" UUID NOT NULL,
  "selector" JSONB NOT NULL,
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
  CONSTRAINT "tool_group_evaluation_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tool_group_evaluation_attempts_state_check" CHECK ("state" IN ('started', 'completed', 'failed', 'unknown')),
  CONSTRAINT "tool_group_evaluation_attempts_metering_check" CHECK ("metering_status" IN ('not_recorded', 'recorded', 'unknown')),
  CONSTRAINT "tool_group_evaluation_attempts_campaign_id_fkey" FOREIGN KEY ("campaign_id", "organization_id", "team_id", "created_by_user_id")
    REFERENCES "tool_group_evaluation_campaigns"("id", "organization_id", "team_id", "created_by_user_id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tool_group_evaluation_attempts_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tool_group_evaluation_attempts_team_id_fkey" FOREIGN KEY ("team_id")
    REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tool_group_evaluation_attempts_campaign_id_trial_id_key"
  ON "tool_group_evaluation_attempts"("campaign_id", "trial_id");
CREATE INDEX "tool_group_evaluation_attempts_owner_started_idx"
  ON "tool_group_evaluation_attempts"("organization_id", "team_id", "created_by_user_id", "started_at");
-- Scoped foreign keys keep audited evidence attached to the exact human/team claim.
CREATE UNIQUE INDEX "tool_group_evaluation_trials_scope_key"
  ON "tool_group_evaluation_trials"("id", "organization_id", "team_id", "created_by_user_id");
CREATE UNIQUE INDEX "tool_group_evaluation_attempts_scope_key"
  ON "tool_group_evaluation_attempts"("id", "organization_id", "team_id", "created_by_user_id");
CREATE TABLE "tool_group_evaluation_usage_evidence" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "created_by_user_id" UUID NOT NULL,
  "legacy_trial_id" UUID,
  "attempt_id" UUID,
  "invocation_id" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "evidence_sha256" CHAR(64) NOT NULL,
  "resolution" TEXT NOT NULL,
  "proof" JSONB NOT NULL,
  "observed_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tool_group_evaluation_usage_evidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tool_group_evaluation_usage_evidence_target_check" CHECK (
    ("legacy_trial_id" IS NOT NULL)::int + ("attempt_id" IS NOT NULL)::int = 1),
  CONSTRAINT "tool_group_evaluation_usage_evidence_resolution_check" CHECK ("resolution" IN ('unknown', 'settled')),
  CONSTRAINT "tool_group_evaluation_usage_evidence_digest_check" CHECK ("evidence_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "tool_group_evaluation_usage_evidence_legacy_fkey" FOREIGN KEY (
    "legacy_trial_id", "organization_id", "team_id", "created_by_user_id") REFERENCES
    "tool_group_evaluation_trials"("id", "organization_id", "team_id", "created_by_user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "tool_group_evaluation_usage_evidence_attempt_fkey" FOREIGN KEY (
    "attempt_id", "organization_id", "team_id", "created_by_user_id") REFERENCES
    "tool_group_evaluation_attempts"("id", "organization_id", "team_id", "created_by_user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "tool_group_evaluation_usage_evidence_source_evidence_sha256_key"
  ON "tool_group_evaluation_usage_evidence"("source", "evidence_sha256");
CREATE INDEX "tool_group_evaluation_usage_evidence_legacy_trial_id_idx"
  ON "tool_group_evaluation_usage_evidence"("legacy_trial_id");
CREATE INDEX "tool_group_evaluation_usage_evidence_attempt_id_idx"
  ON "tool_group_evaluation_usage_evidence"("attempt_id");
CREATE FUNCTION tool_group_evaluation_evidence_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Evaluation usage evidence is append-only';
END;
$$;
CREATE TRIGGER tool_group_evaluation_evidence_immutable
  BEFORE UPDATE OR DELETE ON "tool_group_evaluation_usage_evidence"
  FOR EACH ROW EXECUTE FUNCTION tool_group_evaluation_evidence_immutable();
