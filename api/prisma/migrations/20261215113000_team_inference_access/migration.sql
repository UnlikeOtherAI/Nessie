-- A team agent must never inherit someone's sign-in or a pending personal choice.
-- Keep the local provider without a model so an automated run cannot incur tier charges.
UPDATE agent_local_inference_bindings b
SET status = 'revoked', reason = 'private_connection', updated_at = CURRENT_TIMESTAMP
FROM agents a, local_inference_hosts h
WHERE a.id = b.agent_id AND a.visibility = 'team' AND NOT a.system_managed
  AND b.host_id = h.id AND h.role IN ('chatgpt', 'local_cli') AND b.status IN ('active', 'pending');

DELETE FROM model_subscription_agent_grants g USING agents a
WHERE a.id = g.agent_id AND a.visibility = 'team' AND NOT a.system_managed
  AND g.scope_user_id = '' AND g.subscription_id IS NOT NULL;

UPDATE agents a
SET model_subscription_id = NULL, local_inference_binding_id = NULL, model = NULL,
    provider = 'local/ollama', model_funding_version = gen_random_uuid(), updated_at = CURRENT_TIMESTAMP
WHERE a.visibility = 'team' AND NOT a.system_managed AND (
  a.model_subscription_id IS NOT NULL OR btrim(a.provider) LIKE 'subscription/%'
  OR a.provider = 'executor/chatgpt' OR (a.provider = 'local/ollama' AND a.model LIKE 'cli:%')
  OR EXISTS (SELECT 1 FROM agent_local_inference_bindings b JOIN local_inference_hosts h ON h.id = b.host_id
    WHERE b.id = a.local_inference_binding_id AND h.role IN ('chatgpt', 'local_cli'))
);

-- The API keeps visibility immutable. Apply the same boundary to imports and future promotion flows.
CREATE FUNCTION guard_team_agent_inference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.visibility <> 'team' OR NEW.system_managed THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.visibility = 'private' THEN
    UPDATE agent_local_inference_bindings
    SET status = 'revoked', reason = 'visibility_changed', updated_at = CURRENT_TIMESTAMP
    WHERE agent_id = NEW.id AND status IN ('pending', 'active');
    DELETE FROM model_subscription_agent_grants WHERE agent_id = NEW.id AND scope_user_id = '';
    IF OLD.local_inference_binding_id IS NOT NULL OR OLD.model_subscription_id IS NOT NULL
      OR btrim(OLD.provider) LIKE 'subscription/%' OR OLD.provider IN ('local/ollama', 'executor/chatgpt') THEN
      NEW.model_subscription_id := NULL;
      NEW.local_inference_binding_id := NULL;
      NEW.provider := 'local/ollama';
      NEW.model := NULL;
      NEW.model_funding_version := gen_random_uuid();
    END IF;
  END IF;
  IF NEW.model_subscription_id IS NOT NULL OR btrim(NEW.provider) LIKE 'subscription/%'
    OR NEW.provider = 'executor/chatgpt' THEN
    RAISE EXCEPTION 'Personal inference requires a private agent' USING ERRCODE = '23514';
  END IF;
  IF NEW.local_inference_binding_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM agent_local_inference_bindings b JOIN local_inference_hosts h ON h.id = b.host_id
    WHERE b.id = NEW.local_inference_binding_id AND b.agent_id = NEW.id AND b.organization_id = NEW.organization_id
    AND (h.role = 'local_weights' OR (h.role = 'local_cli' AND h.cli_engine = 'codex'
      AND h.cli_profile_id IS NOT NULL AND b.capability_snapshot ?& ARRAY['cliTeamGrant', 'uoaTeamGrant']))
  ) THEN
    RAISE EXCEPTION 'Team inference requires a team connection' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER agents_team_inference
BEFORE INSERT OR UPDATE OF visibility, local_inference_binding_id, model_subscription_id, provider ON agents
FOR EACH ROW EXECUTE FUNCTION guard_team_agent_inference();
