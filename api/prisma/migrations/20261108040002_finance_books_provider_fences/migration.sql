-- Finance owns generations only for Xero sources or connections with retained evidence.
-- A skipped override still excludes concurrent provider activation on this connection.
-- All new advisory acquisitions are transaction-scoped, per connection and nonblocking.
CREATE INDEX finance_books_preparations_connection_idx ON finance_books_preparations(connection_id);

CREATE FUNCTION finance_books_has_evidence(connection uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM finance_books_preparations WHERE connection_id = connection)
    OR EXISTS (SELECT 1 FROM finance_books_bindings WHERE connection_id = connection)
$$;

CREATE FUNCTION finance_books_is_xero(config jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(config->>'transport' = 'first_party' AND config->>'provider' = 'xero', false)
$$;

CREATE FUNCTION finance_books_source_guard(connection uuid, exclusive boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE acquired boolean; lock_key bigint := hashtextextended('finance-books-source:' || connection::text, 0);
BEGIN
  IF exclusive THEN acquired := pg_try_advisory_xact_lock(lock_key);
  ELSE acquired := pg_try_advisory_xact_lock_shared(lock_key); END IF;
  IF NOT acquired THEN
    RAISE EXCEPTION 'Finance books source is changing; retry the connection write' USING ERRCODE = '55P03';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION finance_books_credential_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid; targets uuid[] := ARRAY[]::uuid[];
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.credential_ref IS NOT DISTINCT FROM OLD.credential_ref
    AND NEW.instance_id = OLD.instance_id AND NEW.principal_type = OLD.principal_type
    AND NEW.principal_id = OLD.principal_id THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' THEN targets := array_append(targets, OLD.instance_id); END IF;
  IF TG_OP <> 'DELETE' THEN targets := array_append(targets, NEW.instance_id); END IF;
  FOR target IN SELECT DISTINCT value FROM unnest(targets) AS value ORDER BY value LOOP
    -- Read the provider AFTER acquiring the guard. A plain provider predicate permits
    -- an uncommitted skipped override to outlive a catalogue activation/version bump.
    PERFORM finance_books_source_guard(target, false);
    IF current_setting('transaction_isolation') IN ('repeatable read', 'serializable') THEN
      -- A transaction snapshot may predate an already committed activation. Its
      -- instance version write must cause a serialization refusal, not a stale skip.
      PERFORM id FROM mcp_server_instances WHERE id = target FOR SHARE NOWAIT;
    END IF;
    IF EXISTS (SELECT 1 FROM mcp_server_instances i JOIN mcp_catalog_entries c ON c.id = i.catalog_entry_id
      WHERE i.id = target AND (finance_books_is_xero(c.default_transport_config) OR finance_books_has_evidence(i.id))) THEN
      -- Canonical OAuth owns instance -> override. A row-first writer must never wait here.
      PERFORM id FROM mcp_server_instances WHERE id = target FOR UPDATE NOWAIT;
      UPDATE mcp_server_instances SET finance_books_version = gen_random_uuid() WHERE id = target;
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;

CREATE OR REPLACE FUNCTION finance_books_instance_version() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.catalog_entry_id IS DISTINCT FROM OLD.catalog_entry_id THEN
    -- Reassignment must not escape a skipped override's connection guard by changing
    -- which catalogue a later activation visits. No catalogue/override row locks added.
    FOR target IN SELECT DISTINCT value FROM unnest(ARRAY[OLD.id, NEW.id]) AS value ORDER BY value LOOP
      PERFORM finance_books_source_guard(target, true);
    END LOOP;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.finance_books_version IS DISTINCT FROM OLD.finance_books_version
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.catalog_entry_id IS DISTINCT FROM OLD.catalog_entry_id
    OR NEW.scope_type IS DISTINCT FROM OLD.scope_type OR NEW.scope_id IS DISTINCT FROM OLD.scope_id
    OR NEW.credential_ref IS DISTINCT FROM OLD.credential_ref
    OR lower(NEW.transport_config->'tenant'->>'id') IS DISTINCT FROM lower(OLD.transport_config->'tenant'->>'id')
    OR (NEW.lifecycle_state IN ('pending_setup', 'paused') AND NEW.lifecycle_state IS DISTINCT FROM OLD.lifecycle_state)
  THEN
    IF NEW.finance_books_version IS DISTINCT FROM OLD.finance_books_version
      OR finance_books_has_evidence(OLD.id) OR finance_books_has_evidence(NEW.id)
      OR EXISTS (SELECT 1 FROM mcp_catalog_entries WHERE id IN (OLD.catalog_entry_id, NEW.catalog_entry_id)
        AND finance_books_is_xero(default_transport_config)) THEN
      NEW.finance_books_version := gen_random_uuid();
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION finance_books_catalogue_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
  IF NEW.default_transport_config IS DISTINCT FROM OLD.default_transport_config OR NEW.auth_method IS DISTINCT FROM OLD.auth_method
    OR NEW.auth_config IS DISTINCT FROM OLD.auth_config THEN
    FOR target IN SELECT id FROM mcp_server_instances WHERE catalog_entry_id = OLD.id
      AND (finance_books_is_xero(OLD.default_transport_config) OR finance_books_is_xero(NEW.default_transport_config)
        OR finance_books_has_evidence(id)) ORDER BY id LOOP
      -- Probe completion owns instance -> catalogue; catalogue-first writers refuse
      -- busy instances. Then exclude skipped overrides before publishing activation.
      PERFORM id FROM mcp_server_instances WHERE id = target AND catalog_entry_id = OLD.id FOR UPDATE NOWAIT;
      IF FOUND THEN
        PERFORM finance_books_source_guard(target, true);
        UPDATE mcp_server_instances SET finance_books_version = gen_random_uuid() WHERE id = target;
      END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END $$;
