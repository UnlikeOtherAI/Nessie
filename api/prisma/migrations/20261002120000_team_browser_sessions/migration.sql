-- One team session per team, and saved tabs keyed by owner and session.
-- Spec: docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md,
-- build step 1.
--
-- A login store now belongs to exactly one team and is one of two kinds: the
-- team session, which names no agent and no person and is used by every
-- agent of the team, or a personal store (an agent and the person whose jar
-- it is). Every saved tab names the agent that owns it, so an agent never
-- sees tabs another agent left in the team session.
--
-- Existing stores are dropped, not migrated: this install holds test data
-- only, and the plan decides that every session starts empty, with no
-- chooser and no recovery path. Their tabs and logins cascade with them, and
-- a session still pointing at one keeps running as an ephemeral one
-- (`cloud_browser_sessions.agent_browser_id` is ON DELETE SET NULL). The
-- Browserbase contexts behind them are not deleted remotely; on a test
-- account they can be removed from the Browserbase dashboard.
DELETE FROM "agent_browsers";

-- CreateEnum
CREATE TYPE "AgentBrowserKind" AS ENUM ('team', 'personal');

-- The table is empty, so the new NOT NULL columns need no default.
ALTER TABLE "agent_browsers" ADD COLUMN "kind" "AgentBrowserKind" NOT NULL,
ADD COLUMN "team_id" UUID NOT NULL,
ALTER COLUMN "agent_id" DROP NOT NULL;

ALTER TABLE "agent_browsers" ADD CONSTRAINT "agent_browsers_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "agent_browsers_team_id_idx" ON "agent_browsers"("team_id");

-- A team session names no agent and no person; a personal store names both.
-- Not representable in the Prisma schema, so it lives here.
ALTER TABLE "agent_browsers" ADD CONSTRAINT "agent_browsers_kind_owner_chk" CHECK (
  ("kind" = 'team'::"AgentBrowserKind" AND "agent_id" IS NULL AND "principal_user_id" IS NULL)
  OR ("kind" = 'personal'::"AgentBrowserKind" AND "agent_id" IS NOT NULL AND "principal_user_id" IS NOT NULL)
);

-- One active team session per team and connection, and one active personal
-- store per team, agent, connection and person. Partial on `active` for the
-- original reason: a tombstoned row lingers until its remote context is
-- confirmed deleted and must not block a fresh store.
DROP INDEX "agent_browsers_active_shared_key";
DROP INDEX "agent_browsers_active_principal_key";

CREATE UNIQUE INDEX "agent_browsers_active_team_key"
  ON "agent_browsers"("team_id", "connection_id")
  WHERE "status" = 'active'::"AgentBrowserStatus" AND "kind" = 'team'::"AgentBrowserKind";

CREATE UNIQUE INDEX "agent_browsers_active_personal_key"
  ON "agent_browsers"("team_id", "agent_id", "connection_id", "principal_user_id")
  WHERE "status" = 'active'::"AgentBrowserStatus" AND "kind" = 'personal'::"AgentBrowserKind";

-- Saved tabs: one set per owner within a session. The table is empty after
-- the cascade above.
DROP INDEX "agent_browser_tabs_agent_browser_id_position_key";

ALTER TABLE "agent_browser_tabs" ADD COLUMN "owner_agent_id" UUID NOT NULL;

CREATE UNIQUE INDEX "agent_browser_tabs_agent_browser_id_owner_agent_id_position_key"
  ON "agent_browser_tabs"("agent_browser_id", "owner_agent_id", "position");

ALTER TABLE "agent_browser_tabs" ADD CONSTRAINT "agent_browser_tabs_owner_agent_fkey"
  FOREIGN KEY ("organization_id", "owner_agent_id") REFERENCES "agents"("organization_id", "id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

-- A login in a team session exists only by its signer's confirmation that it
-- is usable by every agent in the team; the signer is `user_id`.
ALTER TABLE "agent_browser_logins" ADD COLUMN "team_share_confirmed_at" TIMESTAMP(3);

-- A selected-site Chrome import lands in a personal store, which now belongs
-- to a team. The executor's upload carries no selected team, so the offer
-- records it. Nullable: an offer made before this migration has none and its
-- upload is refused.
ALTER TABLE "browser_cookie_imports" ADD COLUMN "team_id" UUID;

ALTER TABLE "browser_cookie_imports" ADD CONSTRAINT "browser_cookie_imports_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
