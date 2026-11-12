-- Explicit confirmation may establish a new generation for future starts on an
-- older computer. Existing session/source rows remain unadmitted: their immutable
-- provenance and the accepted-start guards below this boundary are unchanged.
-- Original owner generations still cannot be replaced or revived.
CREATE OR REPLACE FUNCTION guard_executor_original_session_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM executors WHERE id = OLD.executor_id) THEN
      RAISE EXCEPTION 'Original session owner requires a new executor pairing';
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'invalidated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'invalidated_at')
      OR (OLD.invalidated_at IS NOT NULL AND NEW.invalidated_at IS DISTINCT FROM OLD.invalidated_at) THEN
      RAISE EXCEPTION 'Original session owner is immutable except terminal invalidation';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM executors e JOIN organizations o ON o.id = e.organization_id
    JOIN users u ON u.id = e.pairing_owner_user_id
    JOIN teams t ON t.id = NEW.team_id JOIN projects p ON p.id = t.project_id
    JOIN uoa_assurance_credentials c ON c.id = NEW.original_assurance_credential_id
    WHERE e.id = NEW.executor_id AND e.scope_kind = 'private'
      AND e.organization_id = NEW.organization_id AND e.pairing_owner_user_id = NEW.owner_user_id
      AND o.external_org_id = NEW.external_org_id AND u.uoa_sub = NEW.owner_uoa_subject
      AND t.external_org_id = NEW.external_org_id AND t.external_team_id = NEW.external_team_id
      AND p.organization_id = NEW.organization_id AND NOT t.system_managed
      AND e.pairing_team_id IN (t.id::text, t.external_team_id)
      AND e.pairing_uoa_identity->>'subject' = NEW.owner_uoa_subject
      AND e.pairing_uoa_identity->>'organizationId' = NEW.external_org_id
      AND e.pairing_uoa_identity->>'teamId' = NEW.external_team_id
      AND e.pairing_uoa_identity->>'assuranceCredentialId' = c.id::text
      AND c.subject = NEW.owner_uoa_subject AND c.organization_id = NEW.external_org_id
      AND c.team_id = NEW.external_team_id AND c.revoked_at IS NULL AND c.expires_at > CURRENT_TIMESTAMP
    FOR SHARE OF e, o, u, t, p, c;
  IF NOT FOUND OR NEW.invalidated_at IS NOT NULL
    OR NEW.owner_uoa_subject = '' OR NEW.owner_uoa_subject ~ '^[[:space:]]|[[:space:]]$'
    OR NEW.external_org_id = '' OR NEW.external_org_id ~ '[[:space:]]'
    OR NEW.external_team_id = '' OR NEW.external_team_id ~ '^[[:space:]]|[[:space:]]$' THEN
    RAISE EXCEPTION 'Original session owner requires fresh exact pairing evidence';
  END IF;
  RETURN NEW;
END $$;
