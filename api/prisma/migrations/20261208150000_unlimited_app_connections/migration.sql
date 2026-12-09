-- Allow unlimited connected accounts per catalogue app and scope, with or without labels.
DROP INDEX IF EXISTS "mcp_server_instance_scope_account_key";
CREATE INDEX IF NOT EXISTS "mcp_server_instance_catalog_scope_idx"
  ON "mcp_server_instances" ("catalog_entry_id", "scope_type", "scope_id");
