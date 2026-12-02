ALTER TABLE "agent_triggers"
  ADD COLUMN "retired_at" TIMESTAMP(3),
  ADD COLUMN "ticket_events_after" TIMESTAMP(3);

ALTER TABLE "tasks" ADD COLUMN "assignment_revision" INTEGER NOT NULL DEFAULT 0;
