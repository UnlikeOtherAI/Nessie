-- Internal-event triggers (docs/standards/internal-events.md). Every column is
-- nullable or defaulted: the previous release's client keeps reading these
-- tables during a blue-green swap.
ALTER TABLE "agent_triggers"
  ADD COLUMN "event_name" TEXT,
  ADD COLUMN "scope_kind" TEXT,
  ADD COLUMN "scope_ref" UUID,
  ADD COLUMN "scope_exclusive" BOOLEAN NOT NULL DEFAULT false;

-- A catalogue trigger has all four; every other row has none.
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_internal_event_shape_chk" CHECK (
  ("event_name" IS NULL AND "scope_kind" IS NULL AND "scope_ref" IS NULL AND "scope_exclusive" = false)
  OR ("event_name" IS NOT NULL AND "scope_kind" IS NOT NULL AND "scope_ref" IS NOT NULL
      AND "type" = 'event'::"AgentTriggerType")
);
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_event_name_chk"
  CHECK ("event_name" IS NULL OR "event_name" ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]+)+$');
-- The closed scope vocabulary; a new kind is a new migration.
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_scope_kind_chk"
  CHECK ("scope_kind" IS NULL OR "scope_kind" IN ('organization', 'comms_endpoint'));

-- The one read a fire makes.
CREATE INDEX "agent_triggers_internal_event_live_idx"
  ON "agent_triggers" ("event_name", "scope_kind", "scope_ref")
  WHERE "event_name" IS NOT NULL AND "enabled" = true AND "status" = 'active';
-- One live trigger per scope for the events that declare it (the responder
-- rule). Prisma cannot express a partial index, so it lives only here.
CREATE UNIQUE INDEX "agent_triggers_internal_event_one_live"
  ON "agent_triggers" ("event_name", "scope_kind", "scope_ref")
  WHERE "scope_exclusive" = true AND "enabled" = true AND "status" = 'active';

ALTER TABLE "agent_trigger_deliveries"
  ADD COLUMN "result" JSONB,
  ADD COLUMN "result_at" TIMESTAMP(3),
  ADD COLUMN "subject_key" TEXT;

-- The read a wake limit makes: one subject's wakes that cost a run, in the
-- last day. Folds, skips and every other trigger's deliveries stay out of it.
CREATE INDEX "agent_trigger_deliveries_subject_wake_idx"
  ON "agent_trigger_deliveries" ("trigger_id", "subject_key", "created_at")
  WHERE "subject_key" IS NOT NULL AND ("payload"->>'outcome') IN ('started', 'pended');

CREATE TABLE "agent_trigger_subject_threads" (
  "trigger_id" UUID NOT NULL,
  "subject_key" TEXT NOT NULL,
  "thread_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_trigger_subject_threads_pkey" PRIMARY KEY ("trigger_id", "subject_key")
);
CREATE UNIQUE INDEX "agent_trigger_subject_threads_thread_id_key" ON "agent_trigger_subject_threads"("thread_id");
ALTER TABLE "agent_trigger_subject_threads" ADD CONSTRAINT "agent_trigger_subject_threads_trigger_id_fkey"
  FOREIGN KEY ("trigger_id") REFERENCES "agent_triggers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_trigger_subject_threads" ADD CONSTRAINT "agent_trigger_subject_threads_thread_id_fkey"
  FOREIGN KEY ("thread_id") REFERENCES "threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
