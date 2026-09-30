-- Reference-only evidence, pins and one-use grants. Remember owns canonical Markdown.
CREATE TABLE "learning_cohorts" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "user_id" uuid,
  "team_id" uuid,
  "scope" text NOT NULL CHECK ("scope" IN ('personal', 'shared')),
  "agent_id" uuid NOT NULL,
  "mode" text NOT NULL DEFAULT 'legacy' CHECK ("mode" IN ('legacy', 'remember', 'disabled')),
  "policy_version" text NOT NULL,
  "updated_at" timestamp(3) NOT NULL,
  CHECK (("scope" = 'personal' AND "user_id" IS NOT NULL AND "team_id" IS NULL)
      OR ("scope" = 'shared' AND "user_id" IS NULL AND "team_id" IS NOT NULL)),
  UNIQUE NULLS NOT DISTINCT ("organization_id", "user_id", "team_id", "agent_id", "scope")
);
CREATE INDEX "learning_cohorts_organization_id_agent_id_scope_idx"
  ON "learning_cohorts"("organization_id", "agent_id", "scope");
CREATE TABLE "learning_evidence_streams" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "agent_id" uuid NOT NULL,
  "thread_id" uuid NOT NULL,
  "cohort_id" uuid NOT NULL REFERENCES "learning_cohorts"("id") ON DELETE CASCADE,
  "next_sequence" bigint NOT NULL DEFAULT 0 CHECK ("next_sequence" >= 0),
  "reviewed_through" bigint NOT NULL DEFAULT 0 CHECK ("reviewed_through" >= 0 AND "reviewed_through" <= "next_sequence"),
  UNIQUE ("cohort_id", "user_id", "thread_id")
);
CREATE TABLE "learning_evidence_events" (
  "id" uuid PRIMARY KEY,
  "stream_id" uuid NOT NULL REFERENCES "learning_evidence_streams"("id") ON DELETE CASCADE,
  "sequence" bigint NOT NULL CHECK ("sequence" > 0),
  "event_key" text NOT NULL UNIQUE,
  "kind" text NOT NULL,
  "source_kind" text NOT NULL,
  "source_id" uuid NOT NULL,
  "source_revision" text NOT NULL,
  "source_root_id" text NOT NULL,
  "source_epoch" integer NOT NULL CHECK ("source_epoch" >= 0),
  "source_anchor" text,
  "actor_context" jsonb NOT NULL,
  "run_id" uuid,
  "task_id" uuid,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("stream_id", "sequence")
);
CREATE TABLE "learning_source_grants" (
  "id" uuid PRIMARY KEY,
  "binding" jsonb NOT NULL,
  "actor_context" jsonb NOT NULL,
  "admission" jsonb,
  "request" jsonb NOT NULL,
  "expires_at" timestamp(3) NOT NULL,
  "checks_remaining" integer NOT NULL DEFAULT 100 CHECK ("checks_remaining" BETWEEN 0 AND 100),
  "last_checked_at" timestamp(3),
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "learning_source_grants_expires_at_idx" ON "learning_source_grants"("expires_at");
CREATE TABLE "learning_reviews" (
  "id" uuid PRIMARY KEY,
  "stream_id" uuid NOT NULL REFERENCES "learning_evidence_streams"("id") ON DELETE CASCADE,
  "after_sequence" bigint NOT NULL,
  "through_sequence" bigint NOT NULL CHECK ("through_sequence" > "after_sequence"),
  "manifest_hash" text NOT NULL,
  "policy_version" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "attempt" integer NOT NULL DEFAULT 0,
  "failure_code" text,
  "receipt_id" text,
  "worker_build" text,
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL,
  UNIQUE ("stream_id", "after_sequence", "through_sequence", "policy_version")
);
CREATE TABLE "learning_run_memories" (
  "id" uuid PRIMARY KEY,
  "organization_id" uuid NOT NULL,
  "run_id" uuid NOT NULL,
  "revision_id" text NOT NULL,
  "bundle_hash" text NOT NULL,
  "context_tokens" integer NOT NULL CHECK ("context_tokens" >= 0),
  "state" text NOT NULL DEFAULT 'injected',
  "created_at" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" timestamp(3) NOT NULL,
  UNIQUE ("run_id", "revision_id")
);
