BEGIN;
SET LOCAL lock_timeout = '5s';

-- Retain conversation and contact links while removing copied reporter profiles.
UPDATE "comms_streams" AS stream
SET "customer_address" = 'nessie:' || link."source_user_id"::text,
    "customer_display_name" = NULL
FROM "comms_nessie_support_links" AS link
WHERE stream."id" = link."stream_id";

UPDATE "comms_messages" AS message
SET "author_label" = NULL
FROM "comms_nessie_support_links" AS link
WHERE message."stream_id" = link."stream_id" AND message."kind" = 'inbound'
  AND message."author_label" IS NOT NULL;

DELETE FROM "comms_contact_name_embeddings" AS embedding
USING "comms_contact_identities" AS identity
WHERE identity."id" = embedding."identity_id" AND identity."provider" = 'nessie';

UPDATE "comms_contact_identities"
SET "sender_label" = NULL, "name_key" = NULL, "handle" = NULL
WHERE "provider" = 'nessie';

UPDATE "queue_jobs"
SET "payload" = "payload" - 'reporter'
WHERE "topic" = 'nessie_support.relay' AND "payload" ? 'reporter';

ALTER TABLE "comms_nessie_support_links"
  DROP COLUMN "name",
  DROP COLUMN "email",
  DROP COLUMN "team_name",
  DROP COLUMN "organization_name";
COMMIT;
