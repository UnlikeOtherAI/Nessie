ALTER TYPE "McpServerScopeType" ADD VALUE 'custom';

ALTER TABLE "mcp_server_instances"
  ADD COLUMN "audience_team_id" UUID,
  ADD COLUMN "audience_user_ids" UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN "audience_project_ids" UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN "audience_all_projects" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT "mcp_instance_custom_audience_shape" CHECK (
    CASE WHEN scope_type::text = 'custom' THEN
      scope_id = id AND audience_team_id IS NOT NULL
      AND (cardinality(audience_user_ids) > 0 OR cardinality(audience_project_ids) > 0 OR audience_all_projects)
    ELSE audience_team_id IS NULL AND cardinality(audience_user_ids) = 0
      AND cardinality(audience_project_ids) = 0 AND NOT audience_all_projects END
  );
CREATE INDEX "mcp_instance_custom_team_idx" ON "mcp_server_instances" ("organization_id", "audience_team_id");
