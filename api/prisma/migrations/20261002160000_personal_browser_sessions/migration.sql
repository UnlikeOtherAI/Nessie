-- One personal session per person per team, and a private session, beside the
-- team session. Spec: docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md,
-- build step 2.
--
-- A personal session is a team plus a person: the agent no longer keys a login
-- store, so the person's Personal Assistant, global agents and personal agents
-- share that person's logins in this team, each in its own tabs. The old
-- personal stores were keyed by agent and are dropped, not migrated — this
-- install holds test data only. Their tabs and logins cascade with them; a
-- session still pointing at one keeps running as a private one.
DELETE FROM "agent_browsers" WHERE "kind" = 'personal'::"AgentBrowserKind";

ALTER TABLE "agent_browsers" DROP CONSTRAINT "agent_browsers_kind_owner_chk";
DROP INDEX "agent_browsers_active_personal_key";
ALTER TABLE "agent_browsers" DROP CONSTRAINT "agent_browsers_organization_id_agent_id_fkey";
DROP INDEX "agent_browsers_organization_id_agent_id_idx";
DROP INDEX "agent_browsers_organization_id_agent_id_principal_user_id_idx";
ALTER TABLE "agent_browsers" DROP COLUMN "agent_id";

-- The team session names no person; a personal session names exactly one.
ALTER TABLE "agent_browsers" ADD CONSTRAINT "agent_browsers_kind_owner_chk" CHECK (
  ("kind" = 'team'::"AgentBrowserKind" AND "principal_user_id" IS NULL)
  OR ("kind" = 'personal'::"AgentBrowserKind" AND "principal_user_id" IS NOT NULL)
);

-- One active personal session per team, connection and person.
CREATE UNIQUE INDEX "agent_browsers_active_personal_key"
  ON "agent_browsers"("team_id", "connection_id", "principal_user_id")
  WHERE "status" = 'active'::"AgentBrowserStatus" AND "kind" = 'personal'::"AgentBrowserKind";

-- Every live browser says which kind of session it is.
CREATE TYPE "CloudBrowserSessionKind" AS ENUM ('team', 'personal', 'private');

ALTER TABLE "cloud_browser_sessions" ADD COLUMN "session_kind" "CloudBrowserSessionKind" NOT NULL DEFAULT 'private';
UPDATE "cloud_browser_sessions" s
SET "session_kind" = 'team'::"CloudBrowserSessionKind"
FROM "agent_browsers" b
WHERE b.id = s.agent_browser_id AND b.kind = 'team'::"AgentBrowserKind";
-- No default: every open states its kind.
ALTER TABLE "cloud_browser_sessions" ALTER COLUMN "session_kind" DROP DEFAULT;

-- A run may hold one live browser in each kind of session, no more.
DROP INDEX "cloud_browser_sessions_live_run_key";
CREATE UNIQUE INDEX "cloud_browser_sessions_live_run_kind_key"
  ON "cloud_browser_sessions"("run_id", "session_kind")
  WHERE "status" IN (
      'allocating'::"CloudBrowserSessionStatus",
      'active'::"CloudBrowserSessionStatus",
      'releasing'::"CloudBrowserSessionStatus",
      'unknown'::"CloudBrowserSessionStatus"
    );
