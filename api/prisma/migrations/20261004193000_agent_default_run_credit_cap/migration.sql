ALTER TABLE agents
  ADD COLUMN "default_run_credit_cap" DECIMAL(20, 6);

ALTER TABLE agents
  ADD CONSTRAINT "Agent_default_run_credit_cap_nonnegative"
  CHECK ("default_run_credit_cap" IS NULL OR "default_run_credit_cap" >= 0);
