-- An agent's sign-in request now names the browser session the login belongs
-- in, and the person signs in there through their own direct browser. The
-- run-bound temporary personal access it replaces is removed, and so is the
-- hand-back marker that let a run adopt the browser a person had just used:
-- nothing writes it any more. Spec:
-- docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md, step 6.
-- Greenfield: no grant needs to survive.

-- A card from the temporary flow can no longer be answered: its grant is gone.
-- Cancelled rather than left open, so nobody presses a card that does nothing.
UPDATE "agent_cards"
  SET "status" = 'cancelled'
  WHERE "status" = 'open' AND "browser_login" ->> 'mode' = 'temporary';

DROP TABLE "browser_personal_access_grants";
DROP TYPE "BrowserPersonalAccessGrantStatus";

ALTER TABLE "agent_browsers" DROP CONSTRAINT "agent_browsers_handed_back_chk";
ALTER TABLE "agent_browsers"
  DROP COLUMN "handed_back_by_user_id",
  DROP COLUMN "handed_back_at";

-- When the person last entered sign-ins into a store. A sign-in card's Done
-- needs one after the card was posted; existing logins start from when they
-- were recorded.
ALTER TABLE "agent_browser_logins"
  ADD COLUMN "last_signed_in_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "agent_browser_logins" SET "last_signed_in_at" = "created_at";
