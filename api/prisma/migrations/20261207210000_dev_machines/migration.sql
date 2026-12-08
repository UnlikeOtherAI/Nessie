ALTER TABLE "executors"
  ADD COLUMN "dev_kind" TEXT NOT NULL DEFAULT 'personal' CHECK ("dev_kind" IN ('personal','team')),
  ADD COLUMN "dev_settings" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "dev_paused_at" TIMESTAMP(3),
  ADD COLUMN "dev_paused_until" TIMESTAMP(3),
  ADD COLUMN "dev_paused_by" JSONB;

CREATE TABLE "dev_ticket_placements" (
  "task_id" UUID PRIMARY KEY REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "platform" TEXT CHECK ("platform" IN ('macos','windows','linux')),
  "pinned_machine_id" UUID REFERENCES "executors"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "set_by_user_id" UUID NOT NULL
);
CREATE INDEX "dev_ticket_placements_pinned_machine_id_idx" ON "dev_ticket_placements"("pinned_machine_id");
