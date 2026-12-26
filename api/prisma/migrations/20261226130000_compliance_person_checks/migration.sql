-- No agent, tool or sweep ever checks a register in `agent_check` mode or moves
-- a deadline as `agent`: a person looks the business up, exactly as in
-- `manual_portal`. Say so on the saved rows, and hold the columns to the modes
-- that exist so a replica of the previous release cannot write the old value back.
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE "finance_register_monitors"
SET "monitor_mode" = 'manual_portal'
WHERE "monitor_mode" = 'agent_check';

UPDATE "finance_compliance_obligations"
SET "adjusted_by" = 'manual'
WHERE "adjusted_by" = 'agent';

ALTER TABLE "finance_register_monitors"
  ADD CONSTRAINT "finance_register_monitors_monitor_mode_check"
  CHECK ("monitor_mode" IN ('auto_api', 'manual_portal'));

ALTER TABLE "finance_compliance_obligations"
  ADD CONSTRAINT "finance_compliance_obligations_adjusted_by_check"
  CHECK ("adjusted_by" IS NULL OR "adjusted_by" IN ('manual', 'register_sync'));
COMMIT;
