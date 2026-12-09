-- Product grants bind original UUIDs AND exact subjects. No membership/profile
-- projection is consulted to bind historical UOA grants.
BEGIN;
ALTER TABLE executor_private_assignments
  ADD COLUMN user_uoa_subject TEXT,
  ADD COLUMN invalidated_at TIMESTAMP(3);

CREATE OR REPLACE FUNCTION assert_executor_private_assignment() RETURNS trigger AS $$
DECLARE
  machine RECORD;
  principal_subject TEXT;
BEGIN
  -- Invalidation is permission subtraction, including during a parent move.
  IF TG_OP = 'UPDATE' AND NEW.invalidated_at IS NOT NULL
    AND NEW.id = OLD.id AND NEW.executor_id = OLD.executor_id
    AND NEW.principal_kind = OLD.principal_kind AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
    AND NEW.agent_id IS NOT DISTINCT FROM OLD.agent_id AND NEW.role = OLD.role
    AND NEW.user_uoa_subject IS NOT DISTINCT FROM OLD.user_uoa_subject THEN
    RETURN NEW;
  END IF;
  SELECT e.scope_kind, e.organization_id, e.pairing_team_id, o.external_org_id
    INTO machine FROM executors e JOIN organizations o ON o.id = e.organization_id
    WHERE e.id = NEW.executor_id FOR SHARE OF e, o;
  IF NOT FOUND OR machine.scope_kind <> 'private' THEN
    RAISE EXCEPTION 'private assignment requires a private executor';
  END IF;
  IF NEW.principal_kind = 'user' THEN
    SELECT uoa_sub INTO principal_subject FROM users WHERE id = NEW.user_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'private executor user reference is unavailable'; END IF;
    IF machine.external_org_id IS NOT NULL THEN
      IF machine.external_org_id = '' OR machine.external_org_id ~ '[[:space:]]'
        OR NEW.user_uoa_subject IS NULL OR NEW.user_uoa_subject = ''
        OR NEW.user_uoa_subject ~ '^[[:space:]]|[[:space:]]$'
        OR NEW.user_uoa_subject IS DISTINCT FROM principal_subject THEN
        RAISE EXCEPTION 'private executor user requires its exact UOA subject';
      END IF;
      PERFORM 1 FROM teams t JOIN projects p ON p.id = t.project_id
        WHERE p.organization_id = machine.organization_id AND NOT t.system_managed
        AND t.external_org_id = machine.external_org_id
        AND t.external_team_id IS NOT NULL AND t.external_team_id <> ''
        AND t.external_team_id !~ '^[[:space:]]|[[:space:]]$'
        AND (t.id::text = machine.pairing_team_id OR t.external_team_id = machine.pairing_team_id
          OR (machine.pairing_team_id IS NULL AND EXISTS (SELECT 1 FROM executor_team_access s
            WHERE s.executor_id = NEW.executor_id AND s.team_id = t.id)))
        FOR SHARE OF t, p;
      IF NOT FOUND THEN RAISE EXCEPTION 'private executor requires a bound team'; END IF;
    ELSE
      IF principal_subject IS NOT NULL OR NEW.user_uoa_subject IS NOT NULL THEN
        RAISE EXCEPTION 'local private executor requires a local user';
      END IF;
      PERFORM 1 FROM organization_members
        WHERE organization_id = machine.organization_id AND user_id = NEW.user_id AND deactivated_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'private executor user must belong to its organization'; END IF;
    END IF;
  ELSE
    IF NEW.user_uoa_subject IS NOT NULL OR NEW.invalidated_at IS NOT NULL THEN
      RAISE EXCEPTION 'agent assignment cannot carry human authority';
    END IF;
    PERFORM 1 FROM agents WHERE id = NEW.agent_id AND organization_id = machine.organization_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'private executor agent must belong to its organization'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Only original FK references participate. Missing/malformed bindings remain
-- historical, disabled rows; no guesses, aliases, UUID replacement or deletion.
-- Temporarily detach just the obsolete guard while converting existing rows.
DROP TRIGGER executor_private_assignments_tenant_guard ON executor_private_assignments;
UPDATE executor_private_assignments a SET user_uoa_subject = u.uoa_sub
  FROM users u, executors e, organizations o
  WHERE a.principal_kind = 'user' AND a.user_id = u.id
    AND a.executor_id = e.id AND e.organization_id = o.id
    AND o.external_org_id IS NOT NULL AND o.external_org_id <> ''
    AND o.external_org_id !~ '[[:space:]]'
    AND u.uoa_sub IS NOT NULL AND u.uoa_sub <> '' AND u.uoa_sub !~ '^[[:space:]]|[[:space:]]$';
UPDATE executor_private_assignments a SET invalidated_at = CURRENT_TIMESTAMP
  FROM executors e, organizations o, users u
  WHERE a.principal_kind = 'user' AND a.executor_id = e.id
    AND e.organization_id = o.id AND a.user_id = u.id
    AND ((o.external_org_id IS NOT NULL AND a.user_uoa_subject IS NULL)
      OR (o.external_org_id IS NULL AND u.uoa_sub IS NOT NULL));
CREATE TRIGGER executor_private_assignments_tenant_guard
BEFORE INSERT OR UPDATE ON executor_private_assignments
FOR EACH ROW EXECUTE FUNCTION assert_executor_private_assignment();

CREATE FUNCTION invalidate_executor_private_assignment_references() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    UPDATE executor_private_assignments SET invalidated_at = CURRENT_TIMESTAMP
      WHERE user_id = NEW.id AND principal_kind = 'user' AND invalidated_at IS NULL;
  ELSIF TG_TABLE_NAME = 'executors' THEN
    UPDATE executor_private_assignments SET invalidated_at = CURRENT_TIMESTAMP
      WHERE executor_id = NEW.id AND principal_kind = 'user' AND invalidated_at IS NULL
      AND (user_uoa_subject IS NOT NULL OR EXISTS (SELECT 1 FROM organizations
        WHERE id IN (OLD.organization_id, NEW.organization_id) AND external_org_id IS NOT NULL));
  ELSIF TG_TABLE_NAME = 'organizations' THEN
    UPDATE executor_private_assignments a SET invalidated_at = CURRENT_TIMESTAMP
      FROM executors e WHERE a.executor_id = e.id AND e.organization_id = NEW.id
      AND a.principal_kind = 'user' AND a.invalidated_at IS NULL;
  ELSIF TG_TABLE_NAME = 'teams' THEN
    UPDATE executor_private_assignments a SET invalidated_at = CURRENT_TIMESTAMP
      FROM executors e, projects p WHERE a.executor_id = e.id AND p.id = OLD.project_id
      AND e.organization_id = p.organization_id
      AND (e.pairing_team_id = OLD.id::text OR e.pairing_team_id = OLD.external_team_id
        OR (e.pairing_team_id IS NULL AND EXISTS (SELECT 1 FROM executor_team_access s
          WHERE s.executor_id = e.id AND s.team_id = OLD.id)))
      AND a.principal_kind = 'user' AND a.invalidated_at IS NULL
      AND (a.user_uoa_subject IS NOT NULL OR EXISTS (SELECT 1 FROM organizations o
        WHERE o.id = e.organization_id AND o.external_org_id IS NOT NULL));
  ELSE
    UPDATE executor_private_assignments a SET invalidated_at = CURRENT_TIMESTAMP
      FROM executors e, teams t WHERE a.executor_id = e.id AND t.project_id = OLD.id
      AND (e.pairing_team_id = t.id::text OR e.pairing_team_id = t.external_team_id
        OR (e.pairing_team_id IS NULL AND EXISTS (SELECT 1 FROM executor_team_access s
          WHERE s.executor_id = e.id AND s.team_id = t.id)))
      AND a.principal_kind = 'user' AND a.invalidated_at IS NULL
      AND (a.user_uoa_subject IS NOT NULL OR EXISTS (SELECT 1 FROM organizations o
        WHERE o.id = e.organization_id AND o.external_org_id IS NOT NULL));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER executor_private_assignment_subject_changed AFTER UPDATE OF uoa_sub ON users
FOR EACH ROW WHEN (OLD.uoa_sub IS DISTINCT FROM NEW.uoa_sub)
EXECUTE FUNCTION invalidate_executor_private_assignment_references();

CREATE FUNCTION invalidate_executor_private_assignment_placement() RETURNS trigger AS $$
DECLARE machine_id UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.team_id IS NOT DISTINCT FROM NEW.team_id THEN RETURN NULL; END IF;
  IF TG_OP = 'DELETE' THEN machine_id := OLD.executor_id; ELSE machine_id := NEW.executor_id; END IF;
  UPDATE executor_private_assignments a SET invalidated_at = CURRENT_TIMESTAMP
    FROM executors e JOIN organizations o ON o.id = e.organization_id
    WHERE a.executor_id = machine_id AND e.id = a.executor_id AND e.pairing_team_id IS NULL
      AND o.external_org_id IS NOT NULL AND a.principal_kind = 'user' AND a.invalidated_at IS NULL;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER executor_private_assignment_placement_changed
AFTER UPDATE OF team_id OR DELETE ON executor_team_access
FOR EACH ROW EXECUTE FUNCTION invalidate_executor_private_assignment_placement();

CREATE TRIGGER executor_private_assignment_team_organization_changed AFTER UPDATE OF organization_id ON projects
FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id)
EXECUTE FUNCTION invalidate_executor_private_assignment_references();
CREATE TRIGGER executor_private_assignment_machine_changed
AFTER UPDATE OF organization_id, pairing_owner_user_id, pairing_team_id, scope_kind ON executors
FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id
  OR OLD.pairing_owner_user_id IS DISTINCT FROM NEW.pairing_owner_user_id
  OR OLD.pairing_team_id IS DISTINCT FROM NEW.pairing_team_id OR OLD.scope_kind IS DISTINCT FROM NEW.scope_kind)
EXECUTE FUNCTION invalidate_executor_private_assignment_references();
CREATE TRIGGER executor_private_assignment_org_changed AFTER UPDATE OF external_org_id ON organizations
FOR EACH ROW WHEN (OLD.external_org_id IS DISTINCT FROM NEW.external_org_id)
EXECUTE FUNCTION invalidate_executor_private_assignment_references();
CREATE TRIGGER executor_private_assignment_team_changed
AFTER UPDATE OF external_org_id, external_team_id, project_id, system_managed ON teams
FOR EACH ROW WHEN (OLD.external_org_id IS DISTINCT FROM NEW.external_org_id
  OR OLD.external_team_id IS DISTINCT FROM NEW.external_team_id
  OR OLD.project_id IS DISTINCT FROM NEW.project_id OR OLD.system_managed IS DISTINCT FROM NEW.system_managed)
EXECUTE FUNCTION invalidate_executor_private_assignment_references();

ALTER TABLE executor_private_assignments ADD CONSTRAINT executor_private_assignment_human_binding
CHECK (principal_kind = 'user' OR (user_uoa_subject IS NULL AND invalidated_at IS NULL));
COMMIT;
