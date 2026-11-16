-- Keep the canonical Prisma entitlement; expose its name ordering to SQL paging.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
ALTER TABLE agents ADD COLUMN list_sort_name text GENERATED ALWAYS AS (lower(name)) STORED;
CREATE INDEX agents_list_name_idx ON agents (organization_id, list_sort_name, id)
  WHERE deleted_at IS NULL AND parent_agent_id IS NULL;
CREATE INDEX agents_list_team_idx ON agents (team_id, deleted_at, parent_agent_id);
CREATE INDEX agents_list_name_trgm_idx ON agents USING gin (name gin_trgm_ops)
  WHERE deleted_at IS NULL AND parent_agent_id IS NULL;
CREATE INDEX agents_list_role_trgm_idx ON agents USING gin (role gin_trgm_ops)
  WHERE deleted_at IS NULL AND parent_agent_id IS NULL;
CREATE INDEX channels_list_visibility_idx ON channels (project_id, visibility) WHERE deleted_at IS NULL;
