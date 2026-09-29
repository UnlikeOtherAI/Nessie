-- Contact identities (docs/plans/2026-09-28-comms/contact-identities/).
--
-- Nessie now owns the channel identities it ingests, the contact that groups
-- them, the contact-anchored CRM record link that replaces the
-- per-conversation comms_customer_links, merge suggestions, model judgements,
-- name-embedding projections and merges. Everything, including the backfill,
-- is in this one file so a deploy is one step. The name fold is defined once,
-- in TypeScript (suggestions.md §1.1), so name_key stays NULL here and the
-- post-migrate reconcile computes it.

-- 1. Enums. CommsActivityKind is recreated rather than extended with ADD VALUE:
-- step 7 writes one of the new values, and a value added by ALTER TYPE cannot
-- be used inside the transaction that added it.
CREATE TYPE "CommsRecordLinkSource" AS ENUM ('manual', 'suggestion', 'merge', 'migrated');
CREATE TYPE "CommsContactSuggestionKind" AS ENUM ('merge', 'link');
CREATE TYPE "CommsContactSuggestionStatus" AS ENUM ('open', 'dismissed', 'applied', 'stale');
CREATE TYPE "CommsContactJudgementVerdict" AS ENUM ('same', 'not_same', 'unsure');
CREATE TYPE "CommsContactMergeCrmState" AS ENUM (
  'not_requested', 'pending', 'done', 'failed', 'approval_required', 'denied'
);

ALTER TYPE "CommsActivityKind" RENAME TO "CommsActivityKind_before_contacts";
CREATE TYPE "CommsActivityKind" AS ENUM (
  'no_reply_needed', 'reply_required', 'claimed', 'assigned', 'state_changed',
  'endpoint_enrolled', 'grant_changed', 'monitor_changed', 'sender_activated',
  'contact_record_linked', 'contact_record_unlinked', 'contact_merged',
  'contact_unmerged', 'identity_moved', 'suggestion_dismissed', 'suggestion_reopened'
);
ALTER TABLE "comms_activities"
  ALTER COLUMN "kind" TYPE "CommsActivityKind" USING "kind"::text::"CommsActivityKind";
DROP TYPE "CommsActivityKind_before_contacts";

-- 2. New columns. An activity may now concern a contact alone, and the
-- migration's own record of a link it could not carry over has no person
-- behind it, so actor_user_id becomes nullable.
ALTER TABLE "comms_activities" ADD COLUMN "contact_id" UUID,
  ALTER COLUMN "actor_user_id" DROP NOT NULL;
ALTER TABLE "comms_activities" DROP CONSTRAINT "comms_activities_scope_check";
ALTER TABLE "comms_activities" ADD CONSTRAINT "comms_activities_scope_check" CHECK (
  "conversation_id" IS NOT NULL OR "endpoint_id" IS NOT NULL OR "contact_id" IS NOT NULL
);
ALTER TABLE "comms_crm_authorities" ADD COLUMN "phone_attribute" TEXT;
ALTER TABLE "comms_streams" ADD COLUMN "identity_id" UUID;

-- 3. Tables.
-- CreateTable
CREATE TABLE "comms_contacts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "merged_into_id" UUID,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_contact_identities" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "provider" "CommsEndpointProvider" NOT NULL,
    "provider_scope" TEXT NOT NULL DEFAULT '',
    "sender_key" TEXT NOT NULL,
    "sender_label" TEXT,
    "name_key" TEXT,
    "handle" TEXT,
    "first_seen_at" TIMESTAMP(3) NOT NULL,
    "last_seen_at" TIMESTAMP(3) NOT NULL,
    "judged_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comms_contact_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_contact_name_embeddings" (
    "id" UUID NOT NULL,
    "identity_id" UUID NOT NULL,
    "content_hash" TEXT NOT NULL,
    "embedding" vector(1024),
    "embedding_model" TEXT,
    "dims" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_contact_name_embeddings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_contact_record_links" (
    "id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "authority_id" UUID NOT NULL,
    "record_type" TEXT NOT NULL,
    "provider_record_id" TEXT NOT NULL,
    "source" "CommsRecordLinkSource" NOT NULL,
    "linked_by_user_id" UUID,
    "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "revoked_reason" TEXT,

    CONSTRAINT "comms_contact_record_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_contact_suggestions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "kind" "CommsContactSuggestionKind" NOT NULL,
    "status" "CommsContactSuggestionStatus" NOT NULL DEFAULT 'open',
    "pair_key" TEXT NOT NULL,
    "contact_id" UUID NOT NULL,
    "other_contact_id" UUID,
    "authority_id" UUID,
    "record_type" TEXT,
    "provider_record_id" TEXT,
    "evidence" JSONB NOT NULL,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_evaluated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "resolved_by_user_id" UUID,
    "resolution" TEXT,

    CONSTRAINT "comms_contact_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_contact_judgements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "pair_key" TEXT NOT NULL,
    "input_hash" TEXT NOT NULL,
    "contact_id" UUID NOT NULL,
    "other_contact_id" UUID NOT NULL,
    "verdict" "CommsContactJudgementVerdict" NOT NULL,
    "reason" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "provider" TEXT,
    "prompt_version" TEXT NOT NULL,
    "origin_user_id" UUID,
    "judged_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comms_contact_judgements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_contact_merges" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "survivor_id" UUID NOT NULL,
    "merged_id" UUID NOT NULL,
    "suggestion_id" UUID,
    "actor_user_id" UUID NOT NULL,
    "moved_identity_ids" UUID[],
    "moved_link_id" UUID,
    "superseded_link_id" UUID,
    "crm_state" "CommsContactMergeCrmState" NOT NULL DEFAULT 'not_requested',
    "crm_survivor_record_id" TEXT,
    "crm_merged_record_id" TEXT,
    "crm_merge_ref" TEXT,
    "crm_error" TEXT,
    "merged_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unmerged_at" TIMESTAMP(3),
    "unmerged_by_user_id" UUID,
    "unmerge_conflicts" JSONB,

    CONSTRAINT "comms_contact_merges_pkey" PRIMARY KEY ("id")
);

-- 4. Indexes.
CREATE INDEX "comms_contacts_organization_id_team_id_merged_into_id_idx" ON "comms_contacts"("organization_id", "team_id", "merged_into_id");
CREATE INDEX "comms_contact_identities_contact_id_idx" ON "comms_contact_identities"("contact_id");
CREATE INDEX "comms_contact_identities_organization_id_team_id_provider_h_idx" ON "comms_contact_identities"("organization_id", "team_id", "provider", "handle");
CREATE INDEX "comms_contact_identities_organization_id_team_id_name_key_idx" ON "comms_contact_identities"("organization_id", "team_id", "name_key");
CREATE UNIQUE INDEX "comms_contact_identities_organization_id_team_id_provider_p_key" ON "comms_contact_identities"("organization_id", "team_id", "provider", "provider_scope", "sender_key");
CREATE UNIQUE INDEX "comms_contact_name_embeddings_identity_id_key" ON "comms_contact_name_embeddings"("identity_id");
CREATE INDEX "comms_contact_name_embeddings_embedding_model_dims_idx" ON "comms_contact_name_embeddings"("embedding_model", "dims");
CREATE INDEX "comms_contact_name_embeddings_status_idx" ON "comms_contact_name_embeddings"("status");
CREATE INDEX "comms_contact_record_links_authority_id_provider_record_id_idx" ON "comms_contact_record_links"("authority_id", "provider_record_id");
CREATE UNIQUE INDEX "comms_contact_record_links_contact_id_authority_id_revoked__key" ON "comms_contact_record_links"("contact_id", "authority_id", "revoked_at");
CREATE UNIQUE INDEX "comms_contact_suggestions_pair_key_key" ON "comms_contact_suggestions"("pair_key");
CREATE INDEX "comms_contact_suggestions_organization_id_team_id_status_ki_idx" ON "comms_contact_suggestions"("organization_id", "team_id", "status", "kind");
CREATE INDEX "comms_contact_suggestions_contact_id_idx" ON "comms_contact_suggestions"("contact_id");
CREATE INDEX "comms_contact_suggestions_other_contact_id_idx" ON "comms_contact_suggestions"("other_contact_id");
CREATE INDEX "comms_contact_judgements_organization_id_team_id_judged_at_idx" ON "comms_contact_judgements"("organization_id", "team_id", "judged_at");
CREATE INDEX "comms_contact_judgements_contact_id_idx" ON "comms_contact_judgements"("contact_id");
CREATE INDEX "comms_contact_judgements_other_contact_id_idx" ON "comms_contact_judgements"("other_contact_id");
CREATE UNIQUE INDEX "comms_contact_judgements_pair_key_input_hash_key" ON "comms_contact_judgements"("pair_key", "input_hash");
CREATE INDEX "comms_contact_merges_survivor_id_merged_at_idx" ON "comms_contact_merges"("survivor_id", "merged_at");
CREATE INDEX "comms_contact_merges_merged_id_idx" ON "comms_contact_merges"("merged_id");
CREATE INDEX "comms_activities_contact_id_created_at_idx" ON "comms_activities"("contact_id", "created_at");
CREATE INDEX "comms_streams_identity_id_idx" ON "comms_streams"("identity_id");

-- The vector width is EMBEDDING_DIMENSIONS (packages/schemas/src/embedding.ts);
-- SQL cannot import the constant, so it is stated once, in the table above,
-- and a width change re-types this column with the other five
-- (docs/standards/embeddings.md). The shortlist filters by team through the
-- identity join after the index scan, which Clients volumes allow.
CREATE INDEX "comms_contact_name_embeddings_vector_hnsw_idx"
  ON "comms_contact_name_embeddings" USING hnsw ("embedding" vector_cosine_ops)
  WHERE "embedding" IS NOT NULL;

-- One active record link per contact and authority. Postgres treats NULLs as
-- distinct in the composite unique above, so this states the rule itself.
CREATE UNIQUE INDEX "comms_contact_record_links_active"
  ON "comms_contact_record_links" ("contact_id", "authority_id") WHERE "revoked_at" IS NULL;

-- 5. Foreign keys. The four references that must never dangle but that an
-- organisation's or team's delete removes from both ends — identity to
-- contact, stream to identity, a merged contact to its survivor, a record link
-- to its authority — are NO ACTION and DEFERRABLE INITIALLY DEFERRED: checked
-- at commit, once every cascade of the delete has run, so the order Postgres
-- runs those cascades in can never refuse the delete, and outside a cascade
-- they still refuse to strand a row.
ALTER TABLE "comms_streams" ADD CONSTRAINT "comms_streams_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "comms_contact_identities"("id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "comms_activities" ADD CONSTRAINT "comms_activities_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "comms_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contacts" ADD CONSTRAINT "comms_contacts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contacts" ADD CONSTRAINT "comms_contacts_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contacts" ADD CONSTRAINT "comms_contacts_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "comms_contacts"("id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "comms_contact_identities" ADD CONSTRAINT "comms_contact_identities_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contact_identities" ADD CONSTRAINT "comms_contact_identities_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contact_identities" ADD CONSTRAINT "comms_contact_identities_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "comms_contacts"("id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "comms_contact_name_embeddings" ADD CONSTRAINT "comms_contact_name_embeddings_identity_id_fkey" FOREIGN KEY ("identity_id") REFERENCES "comms_contact_identities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contact_record_links" ADD CONSTRAINT "comms_contact_record_links_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "comms_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contact_record_links" ADD CONSTRAINT "comms_contact_record_links_authority_id_fkey" FOREIGN KEY ("authority_id") REFERENCES "comms_crm_authorities"("id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "comms_contact_suggestions" ADD CONSTRAINT "comms_contact_suggestions_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "comms_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contact_suggestions" ADD CONSTRAINT "comms_contact_suggestions_other_contact_id_fkey" FOREIGN KEY ("other_contact_id") REFERENCES "comms_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contact_judgements" ADD CONSTRAINT "comms_contact_judgements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contact_merges" ADD CONSTRAINT "comms_contact_merges_survivor_id_fkey" FOREIGN KEY ("survivor_id") REFERENCES "comms_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contact_merges" ADD CONSTRAINT "comms_contact_merges_merged_id_fkey" FOREIGN KEY ("merged_id") REFERENCES "comms_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 6. Backfill email identities from existing streams. The two parsers mirror
-- the TypeScript intake exactly: the key is normalizeAddress
-- (packages/agent-mail/src/address.ts) — the angle-bracket part when present,
-- trimmed, lower-cased, refused without an '@' or with whitespace inside — and
-- the label is the display-name part of a "Name <address>" value with one
-- pair of surrounding quotes removed (packages/team-admin/src/comms-contact-identity.ts).
-- A stream whose address is refused keeps identity_id NULL ("Unknown sender").
CREATE FUNCTION pg_temp.comms_contact_email_key(raw text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN candidate LIKE '%@%' AND candidate !~ '\s' THEN candidate END
  FROM (
    SELECT lower(btrim(coalesce(
      substring(btrim(raw, E' \t\r\n') from '<([^>]+)>'),
      btrim(raw, E' \t\r\n')
    ), E' \t\r\n')) AS candidate
  ) AS parsed
$$;

CREATE FUNCTION pg_temp.comms_contact_email_label(raw text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN btrim(raw, E' \t\r\n') ~ '<[^>]+>' THEN nullif(btrim(regexp_replace(
    btrim(regexp_replace(btrim(raw, E' \t\r\n'), '<[^>]*>', '', 'g'), E' \t\r\n'),
    '^"(.*)"$', '\1'
  ), E' \t\r\n'), '') END
$$;

-- One contact and one identity per distinct (organisation, team, address):
-- first seen at the oldest stream, last seen at the newest update, labelled by
-- the newest stream that carried a display name.
WITH parsed AS (
  SELECT e.organization_id, e.team_id,
    pg_temp.comms_contact_email_key(s.customer_address) AS sender_key,
    pg_temp.comms_contact_email_label(s.customer_address) AS sender_label,
    s.created_at, s.updated_at
  FROM comms_streams s
  JOIN comms_endpoints e ON e.id = s.endpoint_id
  WHERE e.provider = 'email'
), grouped AS MATERIALIZED (
  SELECT gen_random_uuid() AS identity_id, gen_random_uuid() AS contact_id,
    organization_id, team_id, sender_key,
    min(created_at) AS first_seen_at,
    max(updated_at) AS last_seen_at,
    (array_agg(sender_label ORDER BY created_at DESC)
      FILTER (WHERE sender_label IS NOT NULL))[1] AS sender_label
  FROM parsed
  WHERE sender_key IS NOT NULL
  GROUP BY organization_id, team_id, sender_key
), contacts AS (
  INSERT INTO comms_contacts (id, organization_id, team_id, revision, created_at, updated_at)
  SELECT contact_id, organization_id, team_id, 1, first_seen_at, now() FROM grouped
)
INSERT INTO comms_contact_identities (
  id, organization_id, team_id, contact_id, provider, provider_scope,
  sender_key, sender_label, first_seen_at, last_seen_at, created_at
)
SELECT identity_id, organization_id, team_id, contact_id, 'email', '',
  sender_key, sender_label, first_seen_at, last_seen_at, now()
FROM grouped;

UPDATE comms_streams AS s
SET identity_id = i.id
FROM comms_endpoints AS e, comms_contact_identities AS i
WHERE e.id = s.endpoint_id
  AND e.provider = 'email'
  AND i.organization_id = e.organization_id
  AND i.team_id = e.team_id
  AND i.provider = 'email'
  AND i.provider_scope = ''
  AND i.sender_key = pg_temp.comms_contact_email_key(s.customer_address);

-- 7. Carry every active per-conversation customer link onto its contact.
-- conversation -> stream -> identity -> contact; one active link per
-- (contact, authority), the newest linked_at winning. A record that loses is
-- written to the contact's activity log so a person can see what was dropped.
WITH resolved AS (
  SELECT l.id, l.authority_id, l.record_type, l.provider_record_id,
    l.linked_by_user_id, l.linked_at, i.contact_id, c.organization_id
  FROM comms_customer_links l
  JOIN comms_conversation_streams cs ON cs.conversation_id = l.conversation_id
  JOIN comms_streams s ON s.id = cs.stream_id
  JOIN comms_contact_identities i ON i.id = s.identity_id
  JOIN comms_contacts c ON c.id = i.contact_id
  WHERE l.revoked_at IS NULL
), kept AS MATERIALIZED (
  SELECT DISTINCT ON (contact_id, authority_id) *
  FROM resolved
  ORDER BY contact_id, authority_id, linked_at DESC, id DESC
), carried AS (
  INSERT INTO comms_contact_record_links (
    id, contact_id, authority_id, record_type, provider_record_id, source,
    linked_by_user_id, linked_at
  )
  SELECT gen_random_uuid(), contact_id, authority_id, record_type, provider_record_id,
    'migrated', linked_by_user_id, linked_at
  FROM kept
)
INSERT INTO comms_activities (id, organization_id, contact_id, actor_user_id, kind, detail, created_at)
SELECT DISTINCT ON (r.contact_id, r.authority_id, r.provider_record_id)
  gen_random_uuid(), r.organization_id, r.contact_id, r.linked_by_user_id,
  'contact_record_unlinked',
  jsonb_build_object(
    'reason', 'migration_conflict',
    'authorityId', r.authority_id,
    'providerRecordId', r.provider_record_id,
    'keptProviderRecordId', k.provider_record_id
  ),
  now()
FROM resolved r
JOIN kept k ON k.contact_id = r.contact_id AND k.authority_id = r.authority_id
WHERE r.provider_record_id <> k.provider_record_id
ORDER BY r.contact_id, r.authority_id, r.provider_record_id, r.linked_at DESC;

-- A link whose conversation reached no identity cannot be carried; it is
-- recorded on the conversation instead.
INSERT INTO comms_activities (id, organization_id, conversation_id, actor_user_id, kind, detail, created_at)
SELECT gen_random_uuid(), cv.organization_id, l.conversation_id, l.linked_by_user_id,
  'contact_record_unlinked',
  jsonb_build_object(
    'reason', 'migration_no_identity',
    'authorityId', l.authority_id,
    'providerRecordId', l.provider_record_id
  ),
  now()
FROM comms_customer_links l
JOIN comms_conversations cv ON cv.id = l.conversation_id
WHERE l.revoked_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM comms_conversation_streams cs
    JOIN comms_streams s ON s.id = cs.stream_id
    WHERE cs.conversation_id = l.conversation_id AND s.identity_id IS NOT NULL
  );

-- 8. The per-conversation link and its verification level are retired: the
-- levels are now an open link suggestion (Suggested), an active record link
-- (Linked) and, later, per-identity evidence (Verified).
DROP TABLE "comms_customer_links";
DROP TYPE "CommsCustomerVerification";
