-- A person may run their own copy of a built-in (one shared agent row) on a
-- model on their own computer. The binding records whose choice it is, so one
-- binding per (agent, person) may be active, and the private choice row points
-- at it. A person-owned agent keeps an empty scope: its owner is the custodian.
ALTER TABLE agent_local_inference_bindings ADD COLUMN scope_user_id VARCHAR(36) NOT NULL DEFAULT '';
DROP INDEX agent_local_inference_bindings_one_active_agent;
CREATE UNIQUE INDEX agent_local_inference_bindings_one_active_agent
  ON agent_local_inference_bindings(agent_id, scope_user_id) WHERE status = 'active';

ALTER TABLE model_subscription_agent_grants ADD COLUMN local_inference_binding_id UUID;
ALTER TABLE model_subscription_agent_grants
  ADD CONSTRAINT model_subscription_agent_grants_local_private_check
  CHECK (local_inference_binding_id IS NULL OR (scope_user_id <> '' AND subscription_id IS NULL));
