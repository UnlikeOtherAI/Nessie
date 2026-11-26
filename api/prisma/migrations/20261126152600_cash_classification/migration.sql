BEGIN;

CREATE UNIQUE INDEX "finance_cash_entries_book_id_id_key" ON "finance_cash_entries"("book_id", "id");

CREATE TABLE "finance_cash_labels" (
  "id" UUID PRIMARY KEY,
  "book_id" UUID NOT NULL,
  "label_group" TEXT NOT NULL,
  "kind" TEXT,
  "name" TEXT NOT NULL CHECK (char_length("name") BETWEEN 1 AND 100),
  "name_key" TEXT NOT NULL CHECK (char_length("name_key") > 0),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "archived" BOOLEAN NOT NULL DEFAULT false,
  CHECK (("label_group" = 'category' AND "kind" IS NOT NULL AND "kind" IN ('income', 'expense', 'transferFee'))
      OR ("label_group" = 'tag' AND "kind" IS NULL)),
  CONSTRAINT "finance_cash_labels_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "finance_cash_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "finance_cash_labels_book_id_label_group_name_key_key" ON "finance_cash_labels"("book_id", "label_group", "name_key");

CREATE TABLE "finance_cash_classifications" (
  "book_id" UUID NOT NULL,
  "entry_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL CHECK ("revision" > 0),
  "category_ids" UUID[] NOT NULL CHECK (cardinality("category_ids") <= 20),
  "tag_ids" UUID[] NOT NULL CHECK (cardinality("tag_ids") <= 30),
  CONSTRAINT "finance_cash_classifications_pkey" PRIMARY KEY ("book_id", "entry_id"),
  CONSTRAINT "finance_cash_classifications_book_id_entry_id_fkey" FOREIGN KEY ("book_id", "entry_id")
    REFERENCES "finance_cash_entries"("book_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "finance_cash_classifications_category_ids_idx" ON "finance_cash_classifications" USING GIN ("category_ids");
CREATE INDEX "finance_cash_classifications_tag_ids_idx" ON "finance_cash_classifications" USING GIN ("tag_ids");

CREATE TABLE "finance_cash_classification_revisions" (
  "book_id" UUID NOT NULL,
  "entry_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL CHECK ("revision" > 0),
  "snapshot" JSONB NOT NULL CHECK (jsonb_typeof("snapshot") = 'object'),
  "saved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "finance_cash_classification_revisions_pkey" PRIMARY KEY ("book_id", "entry_id", "revision"),
  CONSTRAINT "finance_cash_classification_revisions_book_id_entry_id_fkey" FOREIGN KEY ("book_id", "entry_id")
    REFERENCES "finance_cash_classifications"("book_id", "entry_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE FUNCTION finance_cash_preserve_classification_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'cash classification revisions are append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER finance_cash_classification_revision_immutable
  BEFORE UPDATE OR DELETE ON "finance_cash_classification_revisions"
  FOR EACH ROW EXECUTE FUNCTION finance_cash_preserve_classification_revision();

CREATE FUNCTION finance_cash_check_classification_head() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  evidence JSONB;
  posted_amount NUMERIC;
  transfer UUID;
  places INTEGER;
  matches_amount BOOLEAN;
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.revision <> 1) OR (TG_OP = 'UPDATE' AND NEW.revision <> OLD.revision + 1) THEN
    RAISE EXCEPTION 'cash classification must advance by one revision' USING ERRCODE = '23514';
  END IF;
  SELECT snapshot INTO evidence FROM finance_cash_classification_revisions
    WHERE book_id = NEW.book_id AND entry_id = NEW.entry_id AND revision = NEW.revision;
  IF evidence IS NULL OR jsonb_typeof(evidence->'splits') IS DISTINCT FROM 'array'
    OR jsonb_typeof(evidence->'tags') IS DISTINCT FROM 'array' OR NEW.category_ids IS DISTINCT FROM ARRAY(
    SELECT (part->>'categoryId')::UUID FROM jsonb_array_elements(evidence->'splits') AS part
  ) OR NEW.tag_ids IS DISTINCT FROM ARRAY(
    SELECT (tag->>'id')::UUID FROM jsonb_array_elements(evidence->'tags') AS tag
  ) THEN
    RAISE EXCEPTION 'cash classification head requires matching revision evidence' USING ERRCODE = '23514';
  END IF;
  IF (SELECT count(*) FROM finance_cash_labels WHERE book_id = NEW.book_id AND label_group = 'category'
        AND id = ANY(NEW.category_ids)) <> cardinality(NEW.category_ids)
    OR (SELECT count(*) FROM finance_cash_labels WHERE book_id = NEW.book_id AND label_group = 'tag'
        AND id = ANY(NEW.tag_ids)) <> cardinality(NEW.tag_ids) THEN
    RAISE EXCEPTION 'cash classification requires labels from its own book' USING ERRCODE = '23514';
  END IF;
  IF cardinality(NEW.category_ids) > 0 THEN
    SELECT e.amount, e.transfer_key, CASE a.currency WHEN 'JPY' THEN 0 WHEN 'KWD' THEN 3 ELSE 2 END
      INTO posted_amount, transfer, places
      FROM finance_cash_entries e JOIN finance_cash_accounts a ON a.book_id = e.book_id AND a.id = e.account_id
      WHERE e.book_id = NEW.book_id AND e.id = NEW.entry_id;
    SELECT sum(amount) = posted_amount AND bool_and(sign(amount) = sign(posted_amount) AND scale(amount) = places)
      INTO matches_amount FROM (
        SELECT (part->>'amount')::NUMERIC AS amount FROM jsonb_array_elements(evidence->'splits') AS part
      ) AS amounts;
    IF transfer IS NOT NULL OR matches_amount IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'cash classification split must conserve the posted amount' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER finance_cash_classification_head_evidence
  AFTER INSERT OR UPDATE ON "finance_cash_classifications" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION finance_cash_check_classification_head();

COMMIT;
