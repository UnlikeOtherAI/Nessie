-- Configuration only. No ledger, credentials, default policy grants or invoice-read admission.
ALTER TYPE "PolicyResourceType" ADD VALUE IF NOT EXISTS 'finance_books';
ALTER TABLE mcp_server_instances ADD COLUMN finance_books_version uuid NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE finance_books_preparations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE NO ACTION,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE NO ACTION,
  actor_id uuid NOT NULL, actor_subject text,
  connection_id uuid NOT NULL, connection_version uuid NOT NULL,
  native_books_id uuid NOT NULL, source_identity text NOT NULL, credential_hash text NOT NULL,
  expected_generation_id uuid,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at timestamp(3) NOT NULL,
  CHECK (expires_at > created_at), CHECK (length(source_identity) = 64 AND length(credential_hash) = 64)
);
CREATE INDEX finance_books_preparations_scope_idx ON finance_books_preparations(organization_id, team_id, actor_id);
CREATE TABLE finance_books_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE NO ACTION,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE NO ACTION,
  provider text NOT NULL DEFAULT 'xero' CHECK (provider = 'xero'),
  native_books_id uuid NOT NULL, connection_id uuid NOT NULL, connection_version uuid NOT NULL,
  source_identity text NOT NULL, credential_hash text NOT NULL,
  preparation_id uuid NOT NULL UNIQUE REFERENCES finance_books_preparations(id) ON DELETE NO ACTION,
  key uuid NOT NULL, actor_id uuid NOT NULL, actor_subject text,
  declaration_version integer NOT NULL DEFAULT 1 CHECK (declaration_version = 1),
  accepted_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  retired_at timestamp(3), retirement_reason text, retired_by uuid,
  UNIQUE (organization_id, team_id, actor_id, key),
  CHECK ((retired_at IS NULL AND retirement_reason IS NULL AND retired_by IS NULL)
    OR (retired_at IS NOT NULL AND retirement_reason IS NOT NULL))
);
-- Installation-wide, deliberately not qualified by local organisation/connection.
CREATE UNIQUE INDEX finance_books_active_owner ON finance_books_bindings(provider, native_books_id) WHERE retired_at IS NULL;
CREATE UNIQUE INDEX finance_books_active_connection ON finance_books_bindings(connection_id) WHERE retired_at IS NULL;
CREATE INDEX finance_books_connection_history ON finance_books_bindings(connection_id, retired_at);

CREATE FUNCTION finance_books_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'finance_books_preparations' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Finance books evidence is retained and immutable';
  END IF;
  IF OLD.retired_at IS NOT NULL OR NEW.retired_at IS NULL
    OR (to_jsonb(NEW) - ARRAY['retired_at','retirement_reason','retired_by'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['retired_at','retirement_reason','retired_by']) THEN
    RAISE EXCEPTION 'Finance books generations can only retire once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_books_preparation_immutable BEFORE UPDATE OR DELETE ON finance_books_preparations
  FOR EACH ROW EXECUTE FUNCTION finance_books_immutable();
CREATE TRIGGER finance_books_binding_immutable BEFORE UPDATE OR DELETE ON finance_books_bindings
  FOR EACH ROW EXECUTE FUNCTION finance_books_immutable();

CREATE FUNCTION finance_books_accept_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Also fence row-first SQL corruption probes against supported connection mutation.
  -- Integrity only: SQL privileges do not establish human authentication.
  PERFORM id FROM mcp_server_instances WHERE id = NEW.connection_id FOR SHARE;
  IF NEW.retired_at IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM finance_books_preparations p
    JOIN mcp_server_instances i ON i.id = p.connection_id
    JOIN teams t ON t.id = p.team_id JOIN projects project ON project.id = t.project_id
    WHERE p.id = NEW.preparation_id AND p.organization_id = NEW.organization_id
      AND project.organization_id = NEW.organization_id AND p.team_id = NEW.team_id
      AND p.actor_id = NEW.actor_id AND p.actor_subject IS NOT DISTINCT FROM NEW.actor_subject
      AND p.connection_id = NEW.connection_id AND p.connection_version = NEW.connection_version
      AND i.organization_id = NEW.organization_id AND i.finance_books_version = NEW.connection_version
      AND i.lifecycle_state = 'active' AND lower(i.transport_config->'tenant'->>'id') = NEW.native_books_id::text
      AND p.native_books_id = NEW.native_books_id AND p.source_identity = NEW.source_identity
      AND p.credential_hash = NEW.credential_hash AND p.expires_at > clock_timestamp()
  ) THEN RAISE EXCEPTION 'Finance books preparation is stale or mismatched' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_books_accept BEFORE INSERT ON finance_books_bindings
  FOR EACH ROW EXECUTE FUNCTION finance_books_accept_guard();

CREATE FUNCTION finance_books_instance_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.finance_books_version IS DISTINCT FROM OLD.finance_books_version
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.catalog_entry_id IS DISTINCT FROM OLD.catalog_entry_id
    OR NEW.scope_type IS DISTINCT FROM OLD.scope_type OR NEW.scope_id IS DISTINCT FROM OLD.scope_id
    OR NEW.credential_ref IS DISTINCT FROM OLD.credential_ref
    OR lower(NEW.transport_config->'tenant'->>'id') IS DISTINCT FROM lower(OLD.transport_config->'tenant'->>'id')
    OR (NEW.lifecycle_state IN ('pending_setup', 'paused') AND NEW.lifecycle_state IS DISTINCT FROM OLD.lifecycle_state)
  THEN NEW.finance_books_version := gen_random_uuid(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_books_instance_version BEFORE UPDATE ON mcp_server_instances
  FOR EACH ROW EXECUTE FUNCTION finance_books_instance_version();
CREATE FUNCTION finance_books_instance_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.finance_books_version IS DISTINCT FROM OLD.finance_books_version THEN
    UPDATE finance_books_bindings SET retired_at = clock_timestamp(), retirement_reason = 'connection_changed'
      WHERE connection_id = OLD.id AND retired_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER finance_books_instance_fence AFTER UPDATE OR DELETE ON mcp_server_instances
  FOR EACH ROW EXECUTE FUNCTION finance_books_instance_fence();

-- Canonical callback takes instance -> override. Row-first writers refuse a busy instance,
-- rather than making an override -> instance -> override deadlock. Refresh keeps the same ref.
CREATE FUNCTION finance_books_credential_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; targets uuid[] := ARRAY[]::uuid[];
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.credential_ref IS NOT DISTINCT FROM OLD.credential_ref
    AND NEW.instance_id = OLD.instance_id AND NEW.principal_type = OLD.principal_type
    AND NEW.principal_id = OLD.principal_id THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' THEN targets := array_append(targets, OLD.instance_id); END IF;
  IF TG_OP <> 'DELETE' THEN targets := array_append(targets, NEW.instance_id); END IF;
  FOR target IN SELECT DISTINCT value FROM unnest(targets) AS value ORDER BY value LOOP
    PERFORM id FROM mcp_server_instances WHERE id = target FOR UPDATE NOWAIT;
    UPDATE mcp_server_instances SET finance_books_version = gen_random_uuid() WHERE id = target;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER finance_books_credential_fence BEFORE INSERT OR UPDATE OR DELETE ON mcp_server_credential_overrides
  FOR EACH ROW EXECUTE FUNCTION finance_books_credential_fence();

CREATE FUNCTION finance_books_catalogue_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.default_transport_config IS DISTINCT FROM OLD.default_transport_config OR NEW.auth_method IS DISTINCT FROM OLD.auth_method
    OR NEW.auth_config IS DISTINCT FROM OLD.auth_config THEN
    UPDATE mcp_server_instances SET finance_books_version = gen_random_uuid() WHERE catalog_entry_id = OLD.id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER finance_books_catalogue_fence AFTER UPDATE ON mcp_catalog_entries
  FOR EACH ROW EXECUTE FUNCTION finance_books_catalogue_fence();
