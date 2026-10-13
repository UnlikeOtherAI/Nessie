-- Additive authority references only; no identity/profile or credential copies.
ALTER TABLE agent_local_inference_bindings
  ADD COLUMN inference_source JSONB,
  ADD COLUMN personal_principal JSONB;
ALTER TABLE local_inference_resources ADD COLUMN inference_source JSONB;
ALTER TABLE runs ADD COLUMN personal_inference_snapshot JSONB;
ALTER TABLE local_inference_attempts
  ADD COLUMN inference_source JSONB,
  ADD COLUMN personal_authority JSONB,
  ADD COLUMN personal_delegation_snapshot JSONB,
  ADD COLUMN root_reservation_run_id UUID,
  ADD COLUMN root_reservation_invocation_id TEXT;
CREATE UNIQUE INDEX local_inference_attempts_root_reservation_invocation_id_key
  ON local_inference_attempts(root_reservation_invocation_id);
