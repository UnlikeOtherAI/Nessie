-- Hardening for national register sync: separate observed vs applied snapshots,
-- optimistic config versioning, and indexed next_check_at scheduling.

ALTER TABLE "finance_register_monitors"
  ADD COLUMN IF NOT EXISTS "observed_snapshot_json" JSONB,
  ADD COLUMN IF NOT EXISTS "config_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "next_check_at" TIMESTAMPTZ(3);

CREATE INDEX IF NOT EXISTS "finance_register_monitors_enabled_monitor_mode_next_check_idx"
  ON "finance_register_monitors"("enabled", "monitor_mode", "next_check_at");

-- Ensure last_reminded_at exists on finance_compliance_obligations (idempotent guard).
ALTER TABLE "finance_compliance_obligations"
  ADD COLUMN IF NOT EXISTS "last_reminded_at" TIMESTAMPTZ(3);
