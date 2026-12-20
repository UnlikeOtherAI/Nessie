-- Per-entity invoice appearance/branding settings (logo, template, accent color,
-- payment details, statutory disclosures) stored append-only per issuer version,
-- plus entity_key/entity_id scoping on finance_drafts so multi-entity teams
-- (e.g. UK + CZ companies in one team) keep drafts cleanly isolated per entity.

ALTER TABLE "finance_native_issuer_versions"
    ADD COLUMN IF NOT EXISTS "appearance" JSONB;

ALTER TABLE "finance_drafts"
    ADD COLUMN IF NOT EXISTS "entity_key" VARCHAR(64) NOT NULL DEFAULT 'default',
    ADD COLUMN IF NOT EXISTS "entity_id" UUID;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'finance_drafts_entity_id_fkey'
    ) THEN
        ALTER TABLE "finance_drafts"
            ADD CONSTRAINT "finance_drafts_entity_id_fkey"
            FOREIGN KEY ("entity_id") REFERENCES "finance_entities"("id")
            ON DELETE RESTRICT ON UPDATE RESTRICT;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS "finance_drafts_org_team_entity_idx"
    ON "finance_drafts"("organization_id", "team_id", "entity_key", "id");

-- Reconcile any preexisting legacy drafts onto their team's matching or default active FinanceEntity.
UPDATE "finance_drafts" AS d
SET "entity_id" = e."id",
    "entity_key" = e."book_key"
FROM "finance_entities" AS e
WHERE d."entity_id" IS NULL
  AND e."organization_id" = d."organization_id"
  AND e."team_id" = d."team_id"
  AND (
    e."book_key" = d."entity_key"
    OR (d."entity_key" = 'default' AND e."is_default" = true AND e."archived_at" IS NULL)
  );

-- Enforce tenant, entity_id, and entity_key (book_key) consistency in PostgreSQL whenever entity_id is set.
CREATE OR REPLACE FUNCTION public.finance_drafts_entity_consistency() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW."entity_id" IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1
            FROM "finance_entities" e
            WHERE e."id" = NEW."entity_id"
              AND e."organization_id" = NEW."organization_id"
              AND e."team_id" = NEW."team_id"
              AND e."book_key" = NEW."entity_key"
        ) THEN
            RAISE EXCEPTION 'finance_drafts entity_id/entity_key tenant mismatch' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgname = 'finance_drafts_entity_consistency_trg'
    ) THEN
        CREATE TRIGGER "finance_drafts_entity_consistency_trg"
            BEFORE INSERT OR UPDATE OF "organization_id", "team_id", "entity_id", "entity_key"
            ON "finance_drafts"
            FOR EACH ROW
            EXECUTE FUNCTION public.finance_drafts_entity_consistency();
    END IF;
END $$;

-- Dedicated registry binding validated invoice logo attachments to their owning
-- team and business entity so arbitrary team/ticket/chat attachments cannot be
-- referenced as invoice logos or read via the logo preview endpoint.
CREATE TABLE IF NOT EXISTS "finance_invoice_logos" (
    "attachment_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "entity_key" VARCHAR(64) NOT NULL DEFAULT 'default',
    "sha256" VARCHAR(64) NOT NULL,
    "mime_type" VARCHAR(32) NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "byte_length" INTEGER NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "finance_invoice_logos_pkey" PRIMARY KEY ("attachment_id"),
    CONSTRAINT "finance_invoice_logos_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "finance_invoice_logos_mime_check" CHECK ("mime_type" IN ('image/png', 'image/jpeg')),
    CONSTRAINT "finance_invoice_logos_dimensions_check" CHECK ("width" BETWEEN 16 AND 4096 AND "height" BETWEEN 16 AND 4096),
    CONSTRAINT "finance_invoice_logos_byte_length_check" CHECK ("byte_length" BETWEEN 1 AND 2097152),
    CONSTRAINT "finance_invoice_logos_attachment_id_fkey"
        FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX IF NOT EXISTS "finance_invoice_logos_scope_idx"
    ON "finance_invoice_logos"("organization_id", "team_id", "entity_key", "created_at" DESC);
