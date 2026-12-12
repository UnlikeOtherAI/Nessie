-- Composite indexes for high-frequency API read paths (request admission,
-- channel/thread/alert listing, project/team/member scoping, board placements,
-- tool call timelines, rate-limit sweeps, and refresh-token revocation checks).
-- Large tables (runs, messages) are indexed in separate single-statement
-- CONCURRENTLY migrations immediately following this one.

CREATE INDEX IF NOT EXISTS "refresh_tokens_family_revoked_expires_idx"
  ON "refresh_tokens"("family_id", "revoked_at", "expires_at");

CREATE INDEX IF NOT EXISTS "refresh_tokens_user_session_revoked_expires_idx"
  ON "refresh_tokens"("user_id", "session_id", "revoked_at", "expires_at");

CREATE INDEX IF NOT EXISTS "organization_members_user_deactivated_idx"
  ON "organization_members"("user_id", "deactivated_at");

CREATE INDEX IF NOT EXISTS "organization_members_org_deactivated_created_idx"
  ON "organization_members"("organization_id", "deactivated_at", "created_at", "id");

CREATE INDEX IF NOT EXISTS "projects_org_team_deleted_idx"
  ON "projects"("organization_id", "team_id", "deleted_at");

CREATE INDEX IF NOT EXISTS "task_board_placements_board_col_pos_idx"
  ON "task_board_placements"("board_id", "column_id", "position");

CREATE INDEX IF NOT EXISTS "project_members_user_id_project_id_idx"
  ON "project_members"("user_id", "project_id");

CREATE INDEX IF NOT EXISTS "teams_project_id_idx"
  ON "teams"("project_id");

CREATE INDEX IF NOT EXISTS "teams_external_org_id_external_team_id_idx"
  ON "teams"("external_org_id", "external_team_id");

CREATE INDEX IF NOT EXISTS "team_members_user_id_team_id_idx"
  ON "team_members"("user_id", "team_id");

CREATE INDEX IF NOT EXISTS "team_members_team_id_created_at_id_idx"
  ON "team_members"("team_id", "created_at", "id");

CREATE INDEX IF NOT EXISTS "channels_org_team_deleted_idx"
  ON "channels"("organization_id", "team_id", "deleted_at");

CREATE INDEX IF NOT EXISTS "channels_team_id_idx"
  ON "channels"("team_id");

CREATE INDEX IF NOT EXISTS "channel_members_user_channel_idx"
  ON "channel_members"("user_id", "channel_id");

CREATE INDEX IF NOT EXISTS "user_alerts_org_user_read_created_id_idx"
  ON "user_alerts"("organization_id", "user_id", "read_at", "created_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "user_statuses_org_active_idx"
  ON "user_statuses"("organization_id", "is_active");

CREATE INDEX IF NOT EXISTS "agent_bindings_agent_id_channel_id_idx"
  ON "agent_bindings"("agent_id", "channel_id");

CREATE INDEX IF NOT EXISTS "agent_bindings_principal_user_id_idx"
  ON "agent_bindings"("principal_user_id");

CREATE INDEX IF NOT EXISTS "tasks_org_team_status_idx"
  ON "tasks"("organization_id", "team_id", "status");

CREATE INDEX IF NOT EXISTS "tasks_project_updated_at_idx"
  ON "tasks"("project_id", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "tool_calls_run_parent_idx"
  ON "tool_calls"("run_id", "parent_tool_call_id");

CREATE INDEX IF NOT EXISTS "rate_limit_buckets_bucket_window_start_idx"
  ON "rate_limit_buckets"("bucket", "window_start");
