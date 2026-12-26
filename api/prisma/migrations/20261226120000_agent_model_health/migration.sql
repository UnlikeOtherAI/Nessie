-- An agent whose AI model stopped answering tells its owner once
-- (docs/standards/capability-health-alerts.md, "An agent's AI model").
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'agent_model_health';

ALTER TABLE agents
  ADD COLUMN model_health_reason text,
  ADD COLUMN model_health_revision integer NOT NULL DEFAULT 0;

-- The bell's reads and its recovery find an agent's own rows by this column.
CREATE INDEX user_alerts_actor_agent_kind_idx ON user_alerts (actor_agent_id, kind);
