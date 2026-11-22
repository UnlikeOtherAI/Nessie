BEGIN;

ALTER TABLE "comms_messages" ADD COLUMN "email_body_media_key" CHAR(64);

ALTER TABLE "outbox_items"
    ADD COLUMN "email_media_required" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "email_media_claim_key" UUID,
    ADD CONSTRAINT "outbox_email_media_claim" CHECK (
        "status" <> 'sending'
        OR "channel" <> 'email'
        -- The admission marker covers parsed Markdown. Also fence the literal
        -- media paths in drafts an older API may have scheduled during rollout.
        OR (NOT "email_media_required"
            AND position('![' in "body") = 0
            AND (position('/documents/' in "body") = 0 OR position('](' in "body") = 0))
        OR ("email_media_claim_key" IS NOT NULL AND "send_key" IS NOT NULL AND "email_media_claim_key" = "send_key")
    ) NOT VALID;

COMMIT;
