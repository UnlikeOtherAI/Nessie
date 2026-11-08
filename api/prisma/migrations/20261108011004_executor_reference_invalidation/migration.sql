-- Reference loss is terminal even when the original bytes are restored before
-- the next read. Product grants and proposals, never identity/membership copies.
BEGIN;

CREATE FUNCTION invalidate_executor_assignment_deleted_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected_teams UUID[];
BEGIN
  IF TG_TABLE_NAME = 'teams' THEN
    affected_teams := ARRAY[OLD.id];
  ELSE
    SELECT array_agg(id) INTO affected_teams FROM teams WHERE project_id = OLD.id;
  END IF;
  -- BEFORE DELETE: original team/project and placement rows still exist here.
  UPDATE executor_private_assignments a SET invalidated_at = CURRENT_TIMESTAMP
    FROM executors e JOIN organizations o ON o.id = e.organization_id
    WHERE a.executor_id = e.id AND a.principal_kind = 'user' AND a.invalidated_at IS NULL
      AND (a.user_uoa_subject IS NOT NULL OR o.external_org_id IS NOT NULL)
      AND EXISTS (SELECT 1 FROM teams t JOIN projects p ON p.id = t.project_id
        WHERE t.id = ANY(affected_teams) AND e.organization_id = p.organization_id
        AND (e.pairing_team_id IN (t.id::text, t.external_team_id)
          OR (e.pairing_team_id IS NULL AND EXISTS (SELECT 1 FROM executor_team_access s
            WHERE s.executor_id = e.id AND s.team_id = t.id))));
  RETURN OLD;
END $$;
CREATE TRIGGER executor_private_assignment_team_deleted BEFORE DELETE ON teams
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_assignment_deleted_scope();
CREATE TRIGGER executor_private_assignment_project_deleted BEFORE DELETE ON projects
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_assignment_deleted_scope();

CREATE OR REPLACE FUNCTION invalidate_executor_private_assignment_placement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE machines UUID[];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(OLD.executor_id, OLD.team_id) IS NOT DISTINCT FROM ROW(NEW.executor_id, NEW.team_id) THEN
      RETURN NULL;
    END IF;
    machines := ARRAY[OLD.executor_id, NEW.executor_id];
  ELSE
    machines := ARRAY[OLD.executor_id];
  END IF;
  UPDATE executor_private_assignments a SET invalidated_at = CURRENT_TIMESTAMP
    FROM executors e JOIN organizations o ON o.id = e.organization_id
    WHERE a.executor_id = ANY(machines) AND e.id = a.executor_id AND e.pairing_team_id IS NULL
      AND o.external_org_id IS NOT NULL AND a.principal_kind = 'user' AND a.invalidated_at IS NULL;
  -- Original owner records are never deleted or retargeted to a replacement.
  UPDATE executor_private_session_owners o SET invalidated_at = CURRENT_TIMESTAMP
    FROM executors e WHERE e.id = o.executor_id AND e.id = ANY(machines)
      AND e.pairing_team_id IS NULL AND o.invalidated_at IS NULL;
  RETURN NULL;
END $$;
DROP TRIGGER executor_private_assignment_placement_changed ON executor_team_access;
CREATE TRIGGER executor_private_assignment_placement_changed
  AFTER UPDATE OF executor_id, team_id OR DELETE ON executor_team_access
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_private_assignment_placement();

-- Existing pending proposals have no proof that their original references did
-- not change and restore before these triggers existed. Require fresh prepare.
-- Completed/rejected/expired history and its exact evidence are left intact.
UPDATE executor_continuations SET status = 'rejected', updated_at = CURRENT_TIMESTAMP
  WHERE subject = 'access_change' AND status = 'pending';

CREATE FUNCTION guard_executor_access_change_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.subject = 'access_change' OR NEW.subject = 'access_change' THEN
    IF ROW(NEW.id, NEW.executor_id, NEW.actor_user_id, NEW.subject, NEW.subject_digest,
      NEW.revisions, NEW.expires_at, NEW.verification_challenge_id, NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id, OLD.executor_id, OLD.actor_user_id, OLD.subject, OLD.subject_digest,
      OLD.revisions, OLD.expires_at, OLD.verification_challenge_id, OLD.created_at) THEN
      RAISE EXCEPTION 'Executor access change original references are immutable';
    END IF;
    IF OLD.status <> 'pending' AND ROW(NEW.status, NEW.consumed_at, NEW.confirmation_token_hash)
      IS DISTINCT FROM ROW(OLD.status, OLD.consumed_at, OLD.confirmation_token_hash) THEN
      RAISE EXCEPTION 'Executor access change is terminal';
    END IF;
  END IF;
  -- Pending review-card token rotation and ordinary status consumption remain supported.
  RETURN NEW;
END $$;
CREATE TRIGGER executor_access_change_reference_guard BEFORE UPDATE ON executor_continuations
  FOR EACH ROW EXECUTE FUNCTION guard_executor_access_change_reference();

CREATE FUNCTION invalidate_executor_access_change_reference() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected_teams UUID[]; machines UUID[];
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    UPDATE executor_continuations c SET status = 'rejected', updated_at = CURRENT_TIMESTAMP
      WHERE c.subject = 'access_change' AND c.status = 'pending'
        AND (c.actor_user_id = OLD.id OR (c.revisions #>> '{change,kind}' = 'private_assignment'
          AND ((c.revisions #>> '{change,assignment,principalKind}' = 'user'
            AND c.revisions #>> '{change,assignment,userId}' = OLD.id::text)
          OR (c.revisions #>> '{change,principal,principalKind}' = 'user'
            AND c.revisions #>> '{change,principal,userId}' = OLD.id::text))));
  ELSIF TG_TABLE_NAME = 'organizations' THEN
    UPDATE executor_continuations c SET status = 'rejected', updated_at = CURRENT_TIMESTAMP
      WHERE c.subject = 'access_change' AND c.status = 'pending'
        AND (c.revisions #>> '{humanAuthority,tenant,organizationId}' = OLD.id::text
          OR EXISTS (SELECT 1 FROM executors e WHERE e.id = c.executor_id AND e.organization_id = OLD.id));
  ELSIF TG_TABLE_NAME IN ('teams', 'projects') THEN
    IF TG_TABLE_NAME = 'teams' THEN
      affected_teams := ARRAY[OLD.id];
    ELSE
      SELECT array_agg(id) INTO affected_teams FROM teams WHERE project_id = OLD.id;
    END IF;
    UPDATE executor_continuations c SET status = 'rejected', updated_at = CURRENT_TIMESTAMP
      WHERE c.subject = 'access_change' AND c.status = 'pending'
        AND (c.revisions #>> '{humanAuthority,tenant,teamId}' = ANY(affected_teams::text[])
          OR EXISTS (SELECT 1 FROM executors e WHERE e.id = c.executor_id
            AND ((TG_TABLE_NAME = 'projects' AND e.project_id = OLD.id)
              OR EXISTS (SELECT 1 FROM teams t JOIN projects p ON p.id = t.project_id
                WHERE t.id = ANY(affected_teams) AND e.organization_id = p.organization_id
                AND (e.pairing_team_id IN (t.id::text, t.external_team_id)
                  OR (e.pairing_team_id IS NULL AND EXISTS (SELECT 1 FROM executor_team_access s
                    WHERE s.executor_id = e.id AND s.team_id = t.id)))))));
  ELSIF TG_TABLE_NAME = 'executor_team_access' THEN
    IF TG_OP = 'UPDATE' THEN
      machines := ARRAY[OLD.executor_id, NEW.executor_id];
    ELSE
      machines := ARRAY[OLD.executor_id];
    END IF;
    UPDATE executor_continuations c SET status = 'rejected', updated_at = CURRENT_TIMESTAMP
      WHERE c.subject = 'access_change' AND c.status = 'pending'
        AND EXISTS (SELECT 1 FROM executors e WHERE e.id = c.executor_id
          AND e.id = ANY(machines) AND e.pairing_team_id IS NULL);
  ELSE
    UPDATE executor_continuations SET status = 'rejected', updated_at = CURRENT_TIMESTAMP
      WHERE subject = 'access_change' AND status = 'pending' AND executor_id = OLD.id;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER executor_access_change_user_changed BEFORE UPDATE OF uoa_sub ON users
  FOR EACH ROW WHEN (OLD.uoa_sub IS DISTINCT FROM NEW.uoa_sub)
  EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_user_deleted BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_org_changed BEFORE UPDATE OF external_org_id ON organizations
  FOR EACH ROW WHEN (OLD.external_org_id IS DISTINCT FROM NEW.external_org_id)
  EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_org_deleted BEFORE DELETE ON organizations
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_team_changed
  BEFORE UPDATE OF external_org_id, external_team_id, project_id, system_managed ON teams
  FOR EACH ROW WHEN (ROW(OLD.external_org_id, OLD.external_team_id, OLD.project_id, OLD.system_managed)
    IS DISTINCT FROM ROW(NEW.external_org_id, NEW.external_team_id, NEW.project_id, NEW.system_managed))
  EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_team_deleted BEFORE DELETE ON teams
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_project_changed BEFORE UPDATE OF organization_id ON projects
  FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id)
  EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_project_deleted BEFORE DELETE ON projects
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_machine_changed
  BEFORE UPDATE OF organization_id, pairing_owner_user_id, pairing_team_id, scope_kind ON executors
  FOR EACH ROW WHEN (ROW(OLD.organization_id, OLD.pairing_owner_user_id, OLD.pairing_team_id, OLD.scope_kind)
    IS DISTINCT FROM ROW(NEW.organization_id, NEW.pairing_owner_user_id, NEW.pairing_team_id, NEW.scope_kind))
  EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_placement_changed BEFORE UPDATE OF executor_id, team_id ON executor_team_access
  FOR EACH ROW WHEN (ROW(OLD.executor_id, OLD.team_id) IS DISTINCT FROM ROW(NEW.executor_id, NEW.team_id))
  EXECUTE FUNCTION invalidate_executor_access_change_reference();
CREATE TRIGGER executor_access_change_placement_deleted BEFORE DELETE ON executor_team_access
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_access_change_reference();

COMMIT;
