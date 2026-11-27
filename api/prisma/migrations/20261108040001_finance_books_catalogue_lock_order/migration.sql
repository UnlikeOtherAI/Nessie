-- Canonical probe completion owns instance -> catalogue. A catalogue source mutation
-- already owns its catalogue row, so it must refuse a busy instance instead of
-- waiting in the opposite order. Preserve the original committed migration.
CREATE OR REPLACE FUNCTION finance_books_catalogue_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.default_transport_config IS DISTINCT FROM OLD.default_transport_config OR NEW.auth_method IS DISTINCT FROM OLD.auth_method
    OR NEW.auth_config IS DISTINCT FROM OLD.auth_config THEN
    PERFORM id FROM mcp_server_instances WHERE catalog_entry_id = OLD.id ORDER BY id FOR UPDATE NOWAIT;
    UPDATE mcp_server_instances SET finance_books_version = gen_random_uuid() WHERE catalog_entry_id = OLD.id;
  END IF;
  RETURN NULL;
END $$;
