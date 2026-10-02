-- Opaque tab handles for the agent's tab tools (browser_tabs). Spec:
-- docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md, step 5.
--
-- A saved tab keeps its handle across sessions; a live session maps each open
-- target to its handle and remembers which tab the agent's verbs drive.
-- Existing rows get a handle of their own from the column default.
ALTER TABLE "agent_browser_tabs"
  ADD COLUMN "handle" TEXT NOT NULL DEFAULT ('tab_'::text || substr(md5((random())::text), 1, 8));

ALTER TABLE "cloud_browser_sessions"
  ADD COLUMN "tab_handles" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "selected_target_id" TEXT;
