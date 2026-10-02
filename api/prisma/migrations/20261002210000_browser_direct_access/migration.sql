-- A person's direct use of the browser from their conversation with
-- themselves. Spec: docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md,
-- build step 3.
--
-- A direct session is a live browser with no agent and no run: the person who
-- opened it (`requested_by_user_id`) is its only owner. Their tabs are theirs,
-- beside every agent's in the same session, never mixed with them.
ALTER TABLE "cloud_browser_sessions" ALTER COLUMN "agent_id" DROP NOT NULL;

ALTER TABLE "cloud_browser_sessions" ADD CONSTRAINT "cloud_browser_sessions_owner_chk" CHECK (
  "agent_id" IS NOT NULL OR ("run_id" IS NULL AND "requested_by_user_id" IS NOT NULL)
);

-- A saved tab belongs to an agent or to a person, never both, never neither.
ALTER TABLE "agent_browser_tabs" ADD COLUMN "owner_user_id" UUID,
ALTER COLUMN "owner_agent_id" DROP NOT NULL;

ALTER TABLE "agent_browser_tabs" ADD CONSTRAINT "agent_browser_tabs_owner_chk" CHECK (
  ("owner_agent_id" IS NULL) <> ("owner_user_id" IS NULL)
);

CREATE UNIQUE INDEX "agent_browser_tabs_agent_browser_id_owner_user_id_position_key"
  ON "agent_browser_tabs"("agent_browser_id", "owner_user_id", "position");

ALTER TABLE "agent_browser_tabs" ADD CONSTRAINT "agent_browser_tabs_owner_user_id_fkey"
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
