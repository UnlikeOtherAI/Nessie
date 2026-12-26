-- In a team approved for shared inference ("uoaTeamGrant"), an agent may also run on its owner's own Codex
-- sign-in, where that owner said yes for that one agent ("ownPlanForTeam"). Every other personal connection
-- stays private. The owner is checked where a connection is chosen: handing the agent on keeps the old choice
-- on it, fenced as "needs_rebinding", so it stops instead of quietly moving to another model.
CREATE OR REPLACE FUNCTION guard_team_agent_inference() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  chosen boolean := TG_OP = 'INSERT';
BEGIN
  IF NEW.visibility <> 'team' OR NEW.system_managed THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    chosen := NEW.local_inference_binding_id IS DISTINCT FROM OLD.local_inference_binding_id;
  END IF;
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
    AND (h.role = 'local_weights' OR (h.role = 'local_cli' AND h.cli_engine = 'codex' AND (
      (h.cli_profile_id IS NOT NULL AND b.capability_snapshot ?& ARRAY['cliTeamGrant', 'uoaTeamGrant'])
      OR (h.cli_profile_id IS NULL AND b.capability_snapshot @> '{"ownPlanForTeam": true}'::jsonb
        AND b.capability_snapshot ? 'uoaTeamGrant'
        AND (NOT chosen OR (h.custodian_user_id = NEW.owner_user_id
          AND b.prepared_editor_user_id = NEW.owner_user_id))))))
  ) THEN
    RAISE EXCEPTION 'Team inference requires a team connection' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
