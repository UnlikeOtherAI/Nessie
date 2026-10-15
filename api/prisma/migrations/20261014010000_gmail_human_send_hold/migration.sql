-- Legacy holds deliberately have no human content receipt and return to review.
ALTER TABLE "gmail_draft_actions" ADD COLUMN "held_human_send_fingerprint" TEXT;
