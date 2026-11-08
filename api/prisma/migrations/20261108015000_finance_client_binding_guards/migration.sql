-- Forward-only hardening of product reference metadata. The original migration remains immutable.
ALTER TABLE installation_settings ADD CONSTRAINT finance_client_namespace_shape CHECK (
  key <> 'finance.crm-namespace' OR COALESCE(CASE WHEN jsonb_typeof(value) = 'object' THEN
    value ?& ARRAY['namespaceId', 'endpoint']
    AND value - 'namespaceId' - 'endpoint' = '{}'::jsonb
    AND jsonb_typeof(value->'namespaceId') = 'string'
    AND (value->>'namespaceId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND jsonb_typeof(value->'endpoint') = 'string'
    AND length(value->>'endpoint') BETWEEN 1 AND 4096
    AND (value->>'endpoint') ~ '^https://[^/@?#[:space:]]+(/[^?#[:space:]]*)?$'
  ELSE false END, false)
);

-- Retired IDs remain duplicate barriers for the lifetime of their owning namespace.
-- PostgreSQL parent cascades run after the owning row has been deleted; preserve those lifecycle deletes.
CREATE FUNCTION preserve_finance_client_binding_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM organizations WHERE id = OLD.organization_id)
    AND EXISTS (SELECT 1 FROM teams WHERE id = OLD.team_id) THEN
    RAISE EXCEPTION 'Finance client binding history cannot be deleted while its owner exists'
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER finance_client_binding_history BEFORE DELETE ON finance_client_bindings
  FOR EACH ROW EXECUTE FUNCTION preserve_finance_client_binding_history();
