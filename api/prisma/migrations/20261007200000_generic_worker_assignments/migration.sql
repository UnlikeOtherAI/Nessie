ALTER TABLE "agent_delegations" ADD COLUMN "worker_assignment" JSONB,
  ADD COLUMN "worker_result" JSONB;
ALTER TABLE "mcp_catalog_entries" ADD COLUMN "purpose_descriptor" JSONB;
ALTER TABLE "mcp_server_instances" ADD COLUMN "catalogue_revision" TEXT;
