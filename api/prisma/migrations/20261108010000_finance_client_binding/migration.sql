-- Product reference metadata; no CRM profile, financial document or UOA hierarchy copy.
CREATE TABLE "finance_client_bindings" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "authority_id" UUID NOT NULL,
  "endpoint_namespace_id" UUID NOT NULL,
  "namespace_hash" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retired_at" TIMESTAMP(3),
  CONSTRAINT "finance_client_bindings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "finance_client_bindings_org_fk" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "finance_client_bindings_team_fk" FOREIGN KEY ("team_id")
    REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "finance_client_bindings_one_active" ON "finance_client_bindings"
  ("organization_id", "team_id") WHERE "retired_at" IS NULL;
CREATE INDEX "finance_client_bindings_authority_id_idx" ON "finance_client_bindings" ("authority_id");

-- Do not let ordinary edits, cache/schema revisions or token refresh rotate identity.
CREATE FUNCTION retire_finance_client_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE finance_client_bindings SET retired_at = CURRENT_TIMESTAMP
      WHERE authority_id = OLD.id AND retired_at IS NULL;
    RETURN OLD;
  END IF;
  IF ROW(NEW.id, NEW.organization_id, NEW.team_id, NEW.provider, NEW.connection_ref,
      NEW.provider_account_id, NEW.external_org_id, NEW.external_team_id)
    IS DISTINCT FROM ROW(OLD.id, OLD.organization_id, OLD.team_id, OLD.provider, OLD.connection_ref,
      OLD.provider_account_id, OLD.external_org_id, OLD.external_team_id) THEN
    UPDATE finance_client_bindings SET retired_at = CURRENT_TIMESTAMP
      WHERE authority_id = OLD.id AND retired_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_client_authority_retirement BEFORE UPDATE OR DELETE ON comms_crm_authorities
  FOR EACH ROW EXECUTE FUNCTION retire_finance_client_authority();

CREATE FUNCTION preserve_finance_client_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id, NEW.organization_id, NEW.team_id, NEW.authority_id, NEW.endpoint_namespace_id,
      NEW.namespace_hash, NEW.created_at) IS DISTINCT FROM ROW(OLD.id, OLD.organization_id, OLD.team_id,
      OLD.authority_id, OLD.endpoint_namespace_id, OLD.namespace_hash, OLD.created_at)
    OR (OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at) THEN
    RAISE EXCEPTION 'Finance client binding identity and retirement are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_client_binding_immutable BEFORE UPDATE ON finance_client_bindings
  FOR EACH ROW EXECUTE FUNCTION preserve_finance_client_binding();

-- Endpoint configuration has an explicit persisted generation, including A -> B -> A.
-- Deleting it or reusing an old generation cannot silently revive old client links.
CREATE FUNCTION transition_finance_client_endpoint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.key <> 'finance.crm-namespace' THEN RETURN NEW; END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Finance CRM namespace must be transitioned, never deleted';
  END IF;
  IF NEW.key <> OLD.key THEN RAISE EXCEPTION 'Finance CRM namespace key is immutable'; END IF;
  IF NEW.value IS DISTINCT FROM OLD.value THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('finance-client-endpoint'::text, 0));
    IF NEW.value->>'namespaceId' IS NULL OR NEW.value->>'endpoint' IS NULL
      OR NEW.value->>'namespaceId' = OLD.value->>'namespaceId'
      OR EXISTS (SELECT 1 FROM finance_client_bindings
        WHERE endpoint_namespace_id::text = NEW.value->>'namespaceId') THEN
      RAISE EXCEPTION 'Finance CRM namespace transition needs a fresh generation';
    END IF;
    UPDATE finance_client_bindings SET retired_at = CURRENT_TIMESTAMP WHERE retired_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_client_endpoint_transition BEFORE UPDATE OR DELETE ON installation_settings
  FOR EACH ROW WHEN (OLD.key = 'finance.crm-namespace') EXECUTE FUNCTION transition_finance_client_endpoint();
