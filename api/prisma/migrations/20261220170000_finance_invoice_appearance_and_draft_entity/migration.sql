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

-- Reconcile any preexisting legacy drafts onto their team's matching FinanceEntity.
-- Priority 1: if the draft was historically prepared into a numbered document, bind it to that
-- document's ledger entity so ledger-scoped draft revision checks remain intact.
-- Priority 2: otherwise match book_key or the team's active default FinanceEntity.
-- Suspend user write/receipt triggers on finance_drafts during this schema backfill so existing
-- revisions (including soft-deleted drafts) are preserved without triggering revision-increment guards.
ALTER TABLE "finance_drafts" DISABLE TRIGGER USER;

UPDATE "finance_drafts" AS d
SET "entity_id" = matched."entity_id",
    "entity_key" = matched."entity_key"
FROM (
    SELECT d2."id" AS draft_id,
           COALESCE(doc_ledger."entity_id", fallback."id") AS entity_id,
           COALESCE(doc_ledger."entity_key", fallback."book_key") AS entity_key
    FROM "finance_drafts" AS d2
    LEFT JOIN LATERAL (
        SELECT l."entity_id", l."entity_key"
        FROM "finance_native_documents" AS doc
        JOIN "finance_native_ledgers" AS l ON l."id" = doc."ledger_id"
        WHERE doc."source_draft_id" = d2."id"
          AND l."organization_id" = d2."organization_id"
          AND l."team_id" = d2."team_id"
        LIMIT 1
    ) AS doc_ledger ON true
    LEFT JOIN LATERAL (
        SELECT fe."id", fe."book_key"
        FROM "finance_entities" AS fe
        WHERE fe."organization_id" = d2."organization_id"
          AND fe."team_id" = d2."team_id"
          AND (
            fe."book_key" = d2."entity_key"
            OR (d2."entity_key" = 'default' AND fe."is_default" = true AND fe."archived_at" IS NULL)
          )
        ORDER BY (fe."book_key" = d2."entity_key") DESC, fe."is_default" DESC, fe."created_at" ASC
        LIMIT 1
    ) AS fallback ON doc_ledger."entity_key" IS NULL
    WHERE d2."entity_id" IS NULL
      AND COALESCE(doc_ledger."entity_key", fallback."book_key") IS NOT NULL
) AS matched
WHERE d."id" = matched.draft_id;

ALTER TABLE "finance_drafts" ENABLE TRIGGER USER;

-- Enforce Bulgarian VAT Act Art. 114(1) / PPZDDS Art. 78 strictly 10-digit common ascending numeric
-- numbering (0000000001-9999999999) shared across all invoices and debit/credit notices of the issuer.
CREATE OR REPLACE FUNCTION public.finance_native_document_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE series finance_native_series; scope finance_native_ledgers; issuer_country text; bg_prev bigint; bg_next bigint; BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable numbered document'; END IF;
  SELECT * INTO STRICT scope FROM finance_native_ledgers WHERE id = NEW.ledger_id;
  IF NEW.kind = 'invoice' AND NOT pg_try_advisory_xact_lock(hashtextextended(
    'finance-drafts:' || scope.organization_id || ':' || scope.team_id, 0)) THEN
    RAISE EXCEPTION 'issue must acquire draft lock before ledger lock' USING ERRCODE = '55P03'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  SELECT * INTO STRICT series FROM finance_native_series WHERE id = NEW.series_id AND ledger_id = NEW.ledger_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM finance_native_operations o WHERE o.id = NEW.operation_id
    AND o.ledger_id = NEW.ledger_id AND o.action = NEW.kind || '.prepare' AND o.result_id = NEW.id)
    OR NEW.issuer_version <> (SELECT max(version) FROM finance_native_issuer_versions WHERE issuer_id=NEW.issuer_id)
    OR NEW.policies->'numbering' IS DISTINCT FROM series.numbering_policy
    OR series.kind <> NEW.kind OR series.issuer_id <> NEW.issuer_id OR EXISTS
    (SELECT 1 FROM finance_native_events WHERE operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'document series/effect mismatch' USING ERRCODE = '23514'; END IF;
  SELECT configuration->>'issuingCountryCode' INTO issuer_country
    FROM finance_native_issuer_versions
    WHERE ledger_id = NEW.ledger_id AND issuer_id = NEW.issuer_id AND version = NEW.issuer_version;
  NEW.series_number := series.next_number;
  IF issuer_country = 'BG' THEN
    IF series.prefix !~ '^[0-9]{0,9}$' THEN
      RAISE EXCEPTION 'Bulgaria requires numeric-only series configuration' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(MAX(number::bigint), 0) INTO bg_prev
      FROM finance_native_documents
      WHERE ledger_id = NEW.ledger_id AND issuer_id = NEW.issuer_id AND number ~ '^[0-9]{10}$';
    bg_next := CASE WHEN bg_prev > 0 THEN bg_prev + 1 ELSE series.first_number END;
    IF bg_next < 1 OR bg_next > 9999999999 THEN
      RAISE EXCEPTION 'Bulgaria requires 10-digit common ascending numeric document numbers (0000000001-9999999999)' USING ERRCODE = '23514';
    END IF;
    NEW.number := lpad(bg_next::text, 10, '0');
  ELSE
    NEW.number := series.prefix || series.next_number::text;
  END IF;
  UPDATE finance_native_series SET next_number = next_number + 1 WHERE id = series.id;
  RETURN NEW;
END $$;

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
