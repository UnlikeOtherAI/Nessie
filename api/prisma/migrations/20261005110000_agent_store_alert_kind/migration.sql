-- The Agent Store's alerts and its one published version
-- (docs/plans/2026-10-05-agent-store/03-architecture.md → "Alerts and audit",
-- "Publishing, submitting, deciding").
--
-- `agent_store` is a bell row for the people behind a listing — a reviewer's
-- decision, a removal — and for every super-admin when a public submission
-- arrives. Like `budget_alert`, it is written in the deploy that adds it, and
-- that is safe: nothing publishes it on a realtime frame, and a replica of the
-- previous build selects bell rows only through its own
-- `visibleUserAlertWhere`, which has no arm for it, so it never reads one.
-- Nothing below uses the new value, so the rest may share this migration's
-- transaction (`ALTER TYPE … ADD VALUE` only forbids using it there).
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'agent_store';

-- The version an `agent_store` row is about, so the bell revalidates it on
-- every read like every other kind's source: a submission stops surfacing
-- once it is decided, and a decision surfaces only in its listing's team.
-- Deleting the version (with its listing or organisation) deletes the row.
ALTER TABLE "user_alerts" ADD COLUMN "agent_listing_version_id" UUID;

ALTER TABLE "user_alerts"
  ADD CONSTRAINT "user_alerts_agent_listing_version_id_fkey"
  FOREIGN KEY ("agent_listing_version_id") REFERENCES "agent_listing_versions"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "user_alerts_agent_listing_version_id_idx"
  ON "user_alerts"("agent_listing_version_id");

-- Exactly one published version per listing. Until now this was held only by
-- `agent_listings.published_version_id`; a publish that failed to supersede
-- the old version first could have left two. The publish transaction
-- supersedes the old version before it marks the new one, so this index never
-- refuses a correct publish.
CREATE UNIQUE INDEX "agent_listing_versions_one_published_per_listing_key"
    ON "agent_listing_versions"("listing_id")
    WHERE "status" = 'published';
