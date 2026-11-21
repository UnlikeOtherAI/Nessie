BEGIN;

ALTER TABLE "email_body_images"
    DROP CONSTRAINT "email_body_images_source_attachment_id_fkey",
    ALTER COLUMN "source_attachment_id" DROP NOT NULL,
    ADD CONSTRAINT "email_body_images_source_attachment_id_fkey"
        FOREIGN KEY ("source_attachment_id") REFERENCES "attachments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "outbox_items"
    DROP CONSTRAINT "outbox_email_media_claim",
    ADD CONSTRAINT "outbox_email_media_claim" CHECK (
        "status" <> 'sending'
        OR "channel" <> 'email'
        OR (NOT "email_media_required"
            AND position('![' in "body") = 0
            AND (position('/documents/' in "body") = 0
                OR (position('](' in "body") = 0 AND position(']:' in "body") = 0)))
        OR ("email_media_claim_key" IS NOT NULL AND "send_key" IS NOT NULL AND "email_media_claim_key" = "send_key")
    ) NOT VALID;

COMMIT;
