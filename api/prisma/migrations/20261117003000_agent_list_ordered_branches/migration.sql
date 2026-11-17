-- The initial list migration is already integrated and remains immutable.
-- A list merges ordinary selected-team agents with the organisation's system tier.
CREATE INDEX agents_list_team_name_idx ON agents (organization_id, team_id, list_sort_name, id)
  WHERE deleted_at IS NULL AND parent_agent_id IS NULL AND system_managed = false;
CREATE INDEX agents_list_system_name_idx ON agents (organization_id, list_sort_name, id)
  WHERE deleted_at IS NULL AND parent_agent_id IS NULL AND system_managed = true;

-- Entitlement follows both project-owned rooms and projectless client rooms.
-- It does not filter deleted_at, so these indexes cannot use that partial predicate.
CREATE INDEX channels_list_project_visibility_idx ON channels (organization_id, project_id, visibility);
CREATE INDEX channels_list_team_visibility_idx ON channels (organization_id, team_id, visibility)
  WHERE project_id IS NULL AND system_channel_type = 'client_channel';
