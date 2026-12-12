-- Original product grants, not UOA identity/membership copies. Existing rows
-- deliberately retain NULL provenance; inventory and pairing cannot backfill it.
BEGIN;
CREATE TABLE executor_private_session_owners (
  executor_id UUID NOT NULL,
  generation_id UUID NOT NULL,
  owner_user_id UUID NOT NULL,
  owner_uoa_subject TEXT NOT NULL,
  organization_id UUID NOT NULL,
  external_org_id TEXT NOT NULL,
  team_id UUID NOT NULL,
  external_team_id TEXT NOT NULL,
  original_assurance_credential_id UUID NOT NULL,
  original_custody_digest TEXT NOT NULL,
  accepted_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  invalidated_at TIMESTAMP(3),
  CONSTRAINT executor_private_session_owners_pkey PRIMARY KEY (executor_id),
  CONSTRAINT executor_private_session_owners_executor_id_fkey FOREIGN KEY (executor_id)
    REFERENCES executors(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT executor_private_session_owner_digest CHECK (original_custody_digest ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX executor_private_session_owners_generation_id_key
  ON executor_private_session_owners(generation_id);
CREATE TABLE executor_private_session_admissions (
  executor_id UUID NOT NULL,
  session_id UUID NOT NULL,
  generation_id UUID NOT NULL,
  owner_key TEXT NOT NULL,
  command_id UUID NOT NULL,
  evidence_digest TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT executor_private_session_admissions_pkey PRIMARY KEY (executor_id, session_id),
  CONSTRAINT executor_private_session_admissions_executor_id_fkey FOREIGN KEY (executor_id)
    REFERENCES executors(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT executor_private_session_admission_digest CHECK (evidence_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT executor_private_session_admission_owner CHECK (owner_key ~ '^sha256:[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX executor_private_session_admissions_command_id_key
  ON executor_private_session_admissions(command_id);
ALTER TABLE executor_bindings ADD COLUMN original_owner_generation UUID;
ALTER TABLE executor_coding_session_sources ADD COLUMN original_owner_generation UUID;
ALTER TABLE executor_host_session_shares
  ADD COLUMN user_uoa_subject TEXT,
  ADD COLUMN granted_by_uoa_subject TEXT,
  ADD COLUMN original_owner_generation UUID,
  ADD COLUMN invalidated_at TIMESTAMP(3);
ALTER TABLE executor_host_sessions
  ADD COLUMN first_observed_at TIMESTAMP(3),
  ADD COLUMN view_origin JSONB,
  ADD COLUMN view_authority JSONB;
ALTER TABLE executor_session_actions ADD COLUMN session_authority JSONB;

-- Original evidence survives custody GC and run/command retention. Only the
-- executor FK cascades: no FK may erase it on user/team/proof deletion.
CREATE FUNCTION guard_executor_original_session_owner() RETURNS trigger LANGUAGE plpgsql AS $$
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
    OR NEW.external_team_id = '' OR NEW.external_team_id ~ '^[[:space:]]|[[:space:]]$'
    OR EXISTS (SELECT 1 FROM executor_host_sessions WHERE executor_id = NEW.executor_id)
    OR EXISTS (SELECT 1 FROM executor_coding_session_sources WHERE executor_id = NEW.executor_id) THEN
    RAISE EXCEPTION 'Original session owner requires fresh exact pairing evidence';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_original_session_owner_guard BEFORE INSERT OR UPDATE OR DELETE
  ON executor_private_session_owners FOR EACH ROW EXECUTE FUNCTION guard_executor_original_session_owner();

CREATE FUNCTION guard_executor_original_session_admission() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE started_at TIMESTAMP(3);
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM executors WHERE id = OLD.executor_id) THEN
      RAISE EXCEPTION 'Original session admission is immutable';
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Original session admission is immutable'; END IF;
    RETURN NEW;
  END IF;
  -- Idempotent accepted receipts keep their original insertion and timestamp.
  IF EXISTS (SELECT 1 FROM executor_private_session_admissions a WHERE a.executor_id = NEW.executor_id
    AND a.session_id = NEW.session_id AND a.generation_id = NEW.generation_id AND a.owner_key = NEW.owner_key
    AND a.command_id = NEW.command_id AND a.evidence_digest = NEW.evidence_digest) THEN RETURN NEW; END IF;
  SELECT c.created_at INTO started_at FROM executor_commands c
    JOIN executor_bindings b ON b.id = c.binding_id
    JOIN executor_private_session_owners o ON o.executor_id = b.executor_id
    WHERE c.id = NEW.command_id AND b.executor_id = NEW.executor_id
      AND b.original_owner_generation = NEW.generation_id AND b.coding_session_owner_key = NEW.owner_key
      AND b.operation_key = 'mcp.call' AND c.state = 'result_acknowledged' AND c.cancel_requested_at IS NULL
      AND o.generation_id = NEW.generation_id AND o.invalidated_at IS NULL
    FOR SHARE OF c, b, o;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM executor_host_sessions h
    WHERE h.executor_id = NEW.executor_id AND h.session_id = NEW.session_id
      AND (h.first_observed_at IS NULL OR h.first_observed_at < started_at OR h.owner_key <> NEW.owner_key)) THEN
    RAISE EXCEPTION 'Original session admission requires its accepted new start';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_original_session_admission_guard BEFORE INSERT OR UPDATE OR DELETE
  ON executor_private_session_admissions FOR EACH ROW EXECUTE FUNCTION guard_executor_original_session_admission();

CREATE FUNCTION guard_executor_original_session_fields() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'executor_host_sessions' THEN
    IF ROW(NEW.executor_id, NEW.session_id, NEW.owner_key, NEW.first_observed_at)
      IS DISTINCT FROM ROW(OLD.executor_id, OLD.session_id, OLD.owner_key, OLD.first_observed_at) THEN
      RAISE EXCEPTION 'Original session identity and first observation are immutable';
    END IF;
  ELSIF TG_TABLE_NAME = 'executor_session_actions' THEN
    IF NEW.session_authority IS DISTINCT FROM OLD.session_authority THEN
      RAISE EXCEPTION 'Original session action authority is immutable';
    END IF;
  ELSIF NEW.original_owner_generation IS DISTINCT FROM OLD.original_owner_generation THEN
    RAISE EXCEPTION 'Original session generation is immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_original_host_session_fields BEFORE UPDATE ON executor_host_sessions
  FOR EACH ROW EXECUTE FUNCTION guard_executor_original_session_fields();
CREATE TRIGGER executor_original_action_fields BEFORE UPDATE ON executor_session_actions
  FOR EACH ROW EXECUTE FUNCTION guard_executor_original_session_fields();
CREATE TRIGGER executor_original_binding_fields BEFORE UPDATE ON executor_bindings
  FOR EACH ROW EXECUTE FUNCTION guard_executor_original_session_fields();
-- The existing persistent_coding_source_immutable guard compares the whole row,
-- so it also protects the newly added generation, including legacy NULL.
CREATE FUNCTION guard_executor_original_generation_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.original_owner_generation IS NOT NULL THEN
    PERFORM 1 FROM executor_private_session_owners WHERE executor_id = NEW.executor_id
      AND generation_id = NEW.original_owner_generation AND invalidated_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Original session generation requires its current accepted owner'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_original_binding_generation BEFORE INSERT ON executor_bindings
  FOR EACH ROW EXECUTE FUNCTION guard_executor_original_generation_insert();
CREATE TRIGGER executor_original_source_generation BEFORE INSERT ON executor_coding_session_sources
  FOR EACH ROW EXECUTE FUNCTION guard_executor_original_generation_insert();

CREATE FUNCTION guard_executor_original_pairing_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.organization_id, NEW.pairing_owner_user_id, NEW.pairing_team_id, NEW.scope_kind)
    IS DISTINCT FROM ROW(OLD.organization_id, OLD.pairing_owner_user_id, OLD.pairing_team_id, OLD.scope_kind)
    AND EXISTS (SELECT 1 FROM executor_private_session_owners WHERE executor_id = OLD.id) THEN
    RAISE EXCEPTION 'Original session scope requires a new executor pairing';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_original_pairing_scope BEFORE UPDATE ON executors
  FOR EACH ROW EXECUTE FUNCTION guard_executor_original_pairing_scope();

CREATE FUNCTION guard_executor_original_session_share() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bound BOOLEAN;
BEGIN
  -- Reference-loss triggers may only subtract access, even after the parent changed.
  IF TG_OP = 'UPDATE' AND NEW.invalidated_at IS NOT NULL
    AND (to_jsonb(NEW) - 'invalidated_at') = (to_jsonb(OLD) - 'invalidated_at') THEN
    NEW.invalidated_at := COALESCE(OLD.invalidated_at, NEW.invalidated_at);
    RETURN NEW;
  END IF;
  SELECT o.external_org_id IS NOT NULL INTO bound FROM executors e
    JOIN organizations o ON o.id = e.organization_id WHERE e.id = NEW.executor_id FOR SHARE OF e, o;
  IF bound THEN
    PERFORM 1 FROM executor_private_session_owners o
      JOIN executor_private_session_admissions a ON a.executor_id = o.executor_id AND a.generation_id = o.generation_id
      JOIN executor_host_sessions h ON h.executor_id = a.executor_id AND h.session_id = a.session_id
      JOIN users recipient ON recipient.id = NEW.user_id JOIN users grantor ON grantor.id = o.owner_user_id
      WHERE o.executor_id = NEW.executor_id AND a.session_id = NEW.session_id AND h.owner_key = a.owner_key
        AND o.invalidated_at IS NULL AND o.generation_id = NEW.original_owner_generation
        AND o.owner_user_id = NEW.granted_by_user_id AND o.owner_uoa_subject = NEW.granted_by_uoa_subject
        AND grantor.uoa_sub = NEW.granted_by_uoa_subject AND recipient.uoa_sub = NEW.user_uoa_subject
        AND o.team_id = NEW.team_id AND NEW.user_uoa_subject <> ''
        AND NEW.user_uoa_subject !~ '^[[:space:]]|[[:space:]]$'
      FOR SHARE OF o, a, h, recipient, grantor;
    IF NOT FOUND OR NEW.invalidated_at IS NOT NULL THEN
      RAISE EXCEPTION 'Bound session shares require exact recipient subjects, grantor and original generation';
    END IF;
    -- Explicit service upsert can renew a share, but cannot renew original ownership.
  ELSIF NEW.user_uoa_subject IS NOT NULL OR NEW.granted_by_uoa_subject IS NOT NULL
    OR NEW.original_owner_generation IS NOT NULL THEN
    RAISE EXCEPTION 'Local session shares cannot carry bound original authority';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_original_session_share_guard BEFORE INSERT OR UPDATE ON executor_host_session_shares
  FOR EACH ROW EXECUTE FUNCTION guard_executor_original_session_share();

-- Neither a changed-then-restored reference nor a replacement UUID may revive
-- the original generation. Expiry/revocation/GC of custody alone is different:
-- accepted ownership remains readable; control still consumes live custody.
CREATE FUNCTION invalidate_executor_original_session_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    UPDATE executor_private_session_owners SET invalidated_at = CURRENT_TIMESTAMP
      WHERE owner_user_id = OLD.id AND invalidated_at IS NULL;
    UPDATE executor_host_session_shares SET invalidated_at = CURRENT_TIMESTAMP
      WHERE (user_id = OLD.id OR granted_by_user_id = OLD.id) AND invalidated_at IS NULL;
  ELSIF TG_TABLE_NAME = 'organizations' THEN
    UPDATE executor_private_session_owners SET invalidated_at = CURRENT_TIMESTAMP
      WHERE organization_id = OLD.id AND invalidated_at IS NULL;
  ELSIF TG_TABLE_NAME = 'teams' THEN
    UPDATE executor_private_session_owners SET invalidated_at = CURRENT_TIMESTAMP
      WHERE team_id = OLD.id AND invalidated_at IS NULL;
    UPDATE executor_host_session_shares SET invalidated_at = CURRENT_TIMESTAMP
      WHERE team_id = OLD.id AND invalidated_at IS NULL;
  ELSE
    UPDATE executor_private_session_owners o SET invalidated_at = CURRENT_TIMESTAMP
      FROM teams t WHERE o.team_id = t.id AND t.project_id = OLD.id AND o.invalidated_at IS NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_original_user_changed AFTER UPDATE OF uoa_sub ON users
  FOR EACH ROW WHEN (OLD.uoa_sub IS DISTINCT FROM NEW.uoa_sub)
  EXECUTE FUNCTION invalidate_executor_original_session_reference();
CREATE TRIGGER executor_original_user_deleted BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_original_session_reference();
CREATE TRIGGER executor_original_org_changed AFTER UPDATE OF external_org_id ON organizations
  FOR EACH ROW WHEN (OLD.external_org_id IS DISTINCT FROM NEW.external_org_id)
  EXECUTE FUNCTION invalidate_executor_original_session_reference();
CREATE TRIGGER executor_original_org_deleted BEFORE DELETE ON organizations
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_original_session_reference();
CREATE TRIGGER executor_original_team_changed AFTER UPDATE OF external_org_id, external_team_id, project_id, system_managed ON teams
  FOR EACH ROW WHEN (ROW(OLD.external_org_id, OLD.external_team_id, OLD.project_id, OLD.system_managed)
    IS DISTINCT FROM ROW(NEW.external_org_id, NEW.external_team_id, NEW.project_id, NEW.system_managed))
  EXECUTE FUNCTION invalidate_executor_original_session_reference();
CREATE TRIGGER executor_original_team_deleted BEFORE DELETE ON teams
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_original_session_reference();
CREATE TRIGGER executor_original_project_changed AFTER UPDATE OF organization_id ON projects
  FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id)
  EXECUTE FUNCTION invalidate_executor_original_session_reference();
CREATE TRIGGER executor_original_project_deleted BEFORE DELETE ON projects
  FOR EACH ROW EXECUTE FUNCTION invalidate_executor_original_session_reference();

-- Fence current execution without rewriting accepted ownership or terminal receipts.
CREATE FUNCTION fence_executor_original_session_control(machine UUID) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE executors SET authorization_revision = authorization_revision + 1,
    active_connection_epoch = active_connection_epoch + 1 WHERE id = machine;
  UPDATE executor_host_sessions SET requested_until = LEAST(requested_until, CURRENT_TIMESTAMP),
    view_origin = NULL, view_authority = NULL, screen_ciphertext = NULL, conversation_ciphertext = NULL
    WHERE executor_id = machine;
  UPDATE executor_session_actions SET state = 'failed', code = 'access_revoked',
    payload_ciphertext = NULL, sealed_secret = NULL, secret_key_version = NULL
    WHERE executor_id = machine AND state = 'pending';
  INSERT INTO executor_coding_session_close_requests(id, executor_id, owner_key, reason)
    SELECT gen_random_uuid(), machine, owner_key, 'access_revoked'
      FROM executor_coding_session_sources WHERE executor_id = machine AND withdrawn_at IS NULL
      GROUP BY owner_key ON CONFLICT DO NOTHING;
  UPDATE executor_coding_session_sources SET withdrawn_at = CURRENT_TIMESTAMP
    WHERE executor_id = machine AND withdrawn_at IS NULL;
END $$;
CREATE FUNCTION fence_invalidated_executor_original_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE executor_host_session_shares SET invalidated_at = CURRENT_TIMESTAMP
    WHERE executor_id = NEW.executor_id AND invalidated_at IS NULL;
  PERFORM fence_executor_original_session_control(NEW.executor_id);
  RETURN NEW;
END $$;
CREATE TRIGGER executor_original_owner_invalidated AFTER UPDATE OF invalidated_at ON executor_private_session_owners
  FOR EACH ROW WHEN (OLD.invalidated_at IS NULL AND NEW.invalidated_at IS NOT NULL)
  EXECUTE FUNCTION fence_invalidated_executor_original_owner();

-- A rotated carrier is not historical ownership. Current scope loss fences its
-- in-flight control, while expiry alone remains a fresh-admission responsibility.
CREATE FUNCTION fence_executor_original_custody_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE machine UUID;
BEGIN
  FOR machine IN SELECT e.id FROM executors e JOIN executor_private_session_owners o ON o.executor_id = e.id
    WHERE e.pairing_uoa_identity->>'assuranceCredentialId' = OLD.id::text ORDER BY e.id
  LOOP
    PERFORM fence_executor_original_session_control(machine);
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER executor_original_custody_changed AFTER UPDATE ON uoa_assurance_credentials
  FOR EACH ROW WHEN (ROW(OLD.subject, OLD.organization_id, OLD.team_id, OLD.token_version,
    OLD.family_id, OLD.connection_id, OLD.client_domain, OLD.assurance_id, OLD.revoked_at)
    IS DISTINCT FROM ROW(NEW.subject, NEW.organization_id, NEW.team_id, NEW.token_version,
    NEW.family_id, NEW.connection_id, NEW.client_domain, NEW.assurance_id, NEW.revoked_at))
  EXECUTE FUNCTION fence_executor_original_custody_change();
CREATE TRIGGER executor_original_custody_deleted BEFORE DELETE ON uoa_assurance_credentials
  FOR EACH ROW EXECUTE FUNCTION fence_executor_original_custody_change();
COMMIT;
