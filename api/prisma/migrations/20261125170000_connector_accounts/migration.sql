ALTER TABLE "mcp_server_instances"
  ADD COLUMN "account_label" VARCHAR(80) NOT NULL DEFAULT '',
  ADD COLUMN "full_toolset" BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX "mcp_server_instance_scope_account_key"
  ON "mcp_server_instances" ("catalog_entry_id", "scope_type", "scope_id", "account_label");
DROP INDEX "mcp_server_instances_catalog_entry_id_scope_type_scope_id_key";
