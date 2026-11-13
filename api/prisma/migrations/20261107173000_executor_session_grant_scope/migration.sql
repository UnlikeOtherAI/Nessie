-- Only product-specific session-grant provenance. Do not project or migrate
-- UOA users, profiles or memberships, and do not guess a legacy grant's scope.
-- Legacy bound grants remain visible to their owner for explicit renewal or
-- removal. Unbound local installations retain their supported local grants.
ALTER TABLE "executor_host_session_shares"
  ADD COLUMN "granted_by_user_id" UUID,
  ADD COLUMN "team_id" UUID;

ALTER TABLE "executor_host_session_shares"
  ADD CONSTRAINT "executor_session_share_scope_all_or_none"
    CHECK (("granted_by_user_id" IS NULL) = ("team_id" IS NULL));
