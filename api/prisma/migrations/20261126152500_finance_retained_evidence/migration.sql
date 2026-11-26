-- The database backup includes the actual source and rendered bytes, keyed by original attachment.
-- Removal of a ticket or of someone's ticket access continues to revoke live reads.
CREATE TABLE finance_retained_files (
  attachment_id uuid PRIMARY KEY REFERENCES attachments(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('ticket','artifact')),
  holder_id uuid NOT NULL,
  storage_key text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes bytea NOT NULL CHECK (octet_length(bytes) <= 16777216 AND encode(sha256(bytes),'hex')=sha256)
);
CREATE FUNCTION finance_retained_file_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE f attachments;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'FINANCE_RETAINED_FILE_IMMUTABLE'; END IF;
  SELECT * INTO STRICT f FROM attachments WHERE id=NEW.attachment_id FOR UPDATE;
  IF f.size_bytes <> octet_length(NEW.bytes) OR f.removed_at IS NOT NULL OR
    f.stored_sha256 IS DISTINCT FROM ('sha256:' || NEW.sha256) OR
    (CASE NEW.kind WHEN 'ticket' THEN f.task_id IS DISTINCT FROM NEW.holder_id OR
      num_nonnulls(f.knowledge_page_id,f.message_id,f.comms_message_id,f.email_message_id,f.executor_command_id)<>0
    ELSE NOT EXISTS (SELECT 1 FROM finance_native_artifact_outputs o WHERE o.artifact_id=NEW.holder_id
      AND o.attachment_id=f.id AND o.sha256=NEW.sha256) END)
    THEN RAISE EXCEPTION 'FINANCE_RETAINED_FILE_MISMATCH'; END IF;
  NEW.storage_key := f.storage_key;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_retained_file_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_retained_files
FOR EACH ROW EXECUTE FUNCTION finance_retained_file_guard();

CREATE FUNCTION finance_retained_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM finance_retained_files WHERE attachment_id=OLD.id)
    AND (NEW.organization_id,NEW.storage_key,NEW.size_bytes,NEW.mime,NEW.stored_sha256)
    IS DISTINCT FROM (OLD.organization_id,OLD.storage_key,OLD.size_bytes,OLD.mime,OLD.stored_sha256)
    THEN RAISE EXCEPTION 'FINANCE_RETAINED_IDENTITY_IMMUTABLE'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_retained_identity_guard BEFORE UPDATE ON attachments
FOR EACH ROW EXECUTE FUNCTION finance_retained_identity_guard();

-- Replaced by the mailbox transport's migration once it owns actual SMTP receipt custody.
CREATE FUNCTION finance_validate_smtp_legal_record(record finance_native_legal_records) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'FINANCE_LEGAL_SMTP_ORIGINAL_REQUIRED'; END $$;

CREATE FUNCTION finance_legal_record_retained() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source->'source'->>'kind' = 'smtp_receipt' THEN
    PERFORM finance_validate_smtp_legal_record(NEW);
  ELSIF NOT EXISTS (SELECT 1 FROM finance_retained_files f WHERE f.attachment_id=NEW.source_attachment_id
    AND f.kind='ticket' AND NEW.source->'source' = jsonb_build_object('kind','ticket','id',f.holder_id)
    AND NEW.source->>'sha256'=f.sha256 AND convert_from(f.bytes,'UTF8')::jsonb=NEW.statement)
    THEN RAISE EXCEPTION 'FINANCE_LEGAL_ORIGINAL_REQUIRED'; END IF;
  IF NEW.record_kind='availability' AND NOT EXISTS (SELECT 1 FROM finance_native_artifacts a
    JOIN finance_native_artifact_outputs o ON o.artifact_id=a.id
    JOIN finance_retained_files f ON f.attachment_id=o.attachment_id AND f.kind='artifact'
      AND f.holder_id=a.id AND f.sha256=o.sha256
    WHERE a.ledger_id=NEW.ledger_id AND a.document_id=NEW.document_id AND
      NEW.statement->'artifact'=jsonb_build_object('id',a.id,'version',a.document_version,'sha256',f.sha256))
    THEN RAISE EXCEPTION 'FINANCE_LEGAL_ARTIFACT_REQUIRED'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_legal_record_retained AFTER INSERT ON finance_native_legal_records
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_legal_record_retained();

CREATE TABLE finance_retained_document_custody (
  document_id uuid PRIMARY KEY REFERENCES finance_native_documents(id) ON DELETE RESTRICT,
  artifact_attachment_id uuid NOT NULL REFERENCES finance_retained_files(attachment_id) ON DELETE RESTRICT,
  minimum_retain_through date NOT NULL, legal_hold boolean NOT NULL, unresolved_claims jsonb NOT NULL
    CHECK (jsonb_typeof(unresolved_claims)='array'),
  legal_record_ids uuid[] NOT NULL CHECK(cardinality(legal_record_ids)>0)
);
CREATE FUNCTION finance_retained_document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'FINANCE_RETAINED_DOCUMENT_IMMUTABLE'; END IF;
  IF NOT EXISTS (SELECT 1 FROM finance_native_artifacts a JOIN finance_native_artifact_outputs o
    ON o.artifact_id=a.id JOIN finance_retained_files f ON f.attachment_id=o.attachment_id
    JOIN finance_native_document_evidence e ON e.document_id=a.document_id
    WHERE a.document_id=NEW.document_id AND f.kind='artifact' AND o.attachment_id=NEW.artifact_attachment_id
      AND f.holder_id=a.id AND o.sha256=f.sha256 AND NEW.minimum_retain_through>=e.minimum_retain_through
      AND (NOT e.legal_hold OR NEW.legal_hold))
    THEN RAISE EXCEPTION 'FINANCE_LEGAL_CUSTODY_MISMATCH'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_retained_document_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_retained_document_custody
FOR EACH ROW EXECUTE FUNCTION finance_retained_document_guard();
-- A custody certificate cannot be deposited in advance of the matching issue transaction.
CREATE FUNCTION finance_retained_certificate_required() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM finance_native_legal_finalizations f
    JOIN finance_native_operations op ON op.ledger_id=f.ledger_id AND op.id=f.operation_id
    WHERE f.document_id=NEW.document_id AND op.writer_transaction_id=pg_current_xact_id()::text
      AND NOT EXISTS (SELECT 1 FROM unnest(NEW.legal_record_ids) AS retained(id)
        WHERE NOT EXISTS (SELECT 1 FROM finance_native_legal_records r WHERE r.id=retained.id AND r.ledger_id=f.ledger_id)))
    THEN RAISE EXCEPTION 'FINANCE_LEGAL_ISSUE_REQUIRED'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_retained_certificate_required AFTER INSERT ON finance_retained_document_custody
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_retained_certificate_required();

CREATE FUNCTION finance_finalization_custody_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM finance_retained_document_custody c
    JOIN finance_native_artifact_outputs o ON o.attachment_id=c.artifact_attachment_id
    JOIN finance_native_artifacts a ON a.id=o.artifact_id
    WHERE c.document_id=NEW.document_id AND a.ledger_id=NEW.ledger_id AND a.document_id=c.document_id
      AND NEW.artifact=jsonb_build_object('id',a.id,'version',a.document_version,'sha256',o.sha256)
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(
        (NEW.selection->'availabilityRecordIds') || (NEW.selection->'responsibilityRecordIds')) AS sel(id)
        WHERE NOT sel.id::uuid=ANY(c.legal_record_ids)))
    THEN RAISE EXCEPTION 'FINANCE_FINALIZATION_CUSTODY_REQUIRED'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_finalization_custody_guard AFTER INSERT ON finance_native_legal_finalizations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_finalization_custody_guard();

CREATE OR REPLACE FUNCTION finance_native_artifact_source_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE d finance_native_documents; op finance_native_operations; f attachments; org UUID; holder JSONB; ev JSONB;
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_SOURCE_IMMUTABLE'; END IF;
  SELECT * INTO STRICT d FROM finance_native_documents WHERE ledger_id=NEW.ledger_id AND id=NEW.document_id;
  SELECT * INTO STRICT op FROM finance_native_operations WHERE ledger_id=d.ledger_id AND id=d.operation_id;
  SELECT organization_id INTO STRICT org FROM finance_native_ledgers WHERE id=d.ledger_id;
  SELECT rules INTO STRICT ev FROM finance_native_document_evidence WHERE ledger_id=d.ledger_id AND document_id=d.id;
  SELECT * INTO STRICT f FROM attachments WHERE id=NEW.attachment_id FOR UPDATE;
  holder := CASE WHEN f.executor_command_id IS NOT NULL THEN jsonb_build_object('kind','executor_command','id',f.executor_command_id)
    WHEN f.message_id IS NOT NULL THEN jsonb_build_object('kind','message','id',f.message_id)
    WHEN f.email_message_id IS NOT NULL THEN jsonb_build_object('kind','email','id',f.email_message_id)
    WHEN f.comms_message_id IS NOT NULL THEN jsonb_build_object('kind','clients_message','id',f.comms_message_id)
    WHEN f.task_id IS NOT NULL THEN jsonb_build_object('kind','ticket','id',f.task_id) ELSE NULL END;
  IF op.writer_transaction_id IS DISTINCT FROM pg_current_xact_id()::text
    OR op.action NOT IN ('invoice.prepare','credit.prepare') OR f.organization_id IS DISTINCT FROM org
    OR NOT EXISTS (SELECT 1 FROM finance_retained_files r WHERE r.attachment_id=f.id AND
      r.kind='ticket' AND r.holder_id=f.task_id AND r.storage_key=f.storage_key)
    OR f.knowledge_page_id IS NOT NULL OR holder IS NULL OR NEW.source IS DISTINCT FROM holder
    OR f.storage_key IS DISTINCT FROM NEW.storage_key OR f.size_bytes IS DISTINCT FROM NEW.size_bytes
    OR EXISTS (SELECT 1 FROM finance_native_events WHERE ledger_id=d.ledger_id AND operation_id=op.id)
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(d.content->'evidence','[]'::jsonb)
      || coalesce(ev->'input'->'original'->'draft'->'evidence','[]'::jsonb)) file
      WHERE file->>'attachmentId'=f.id::text)
    THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_SOURCE_MISMATCH'; END IF;
  IF d.kind='credit' AND EXISTS (SELECT 1 FROM jsonb_array_elements(ev->'input'->'original'->'draft'->'evidence') file
    WHERE file->>'attachmentId'=f.id::text) AND NOT EXISTS
    (SELECT 1 FROM finance_native_artifact_source_files prior WHERE prior.ledger_id=d.ledger_id
      AND prior.document_id=d.original_invoice_id AND prior.attachment_id=f.id
      AND prior.source=NEW.source AND prior.storage_key=NEW.storage_key AND prior.size_bytes=NEW.size_bytes)
    THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_ORIGINAL_SOURCE_REQUIRED'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION finance_native_finalization_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  op finance_native_operations; d finance_native_documents; p finance_native_document_preparations;
  le finance_native_document_evidence; r finance_native_legal_records; selected UUID;
  earliest TIMESTAMP; last_legal_sequence BIGINT; role_count INTEGER := 0; roles TEXT[] := ARRAY[]::text[]; original_input JSONB;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable native legal finalization'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  SELECT * INTO STRICT op FROM finance_native_operations WHERE ledger_id=NEW.ledger_id AND id=NEW.operation_id;
  SELECT * INTO STRICT d FROM finance_native_documents WHERE ledger_id=NEW.ledger_id AND id=NEW.document_id;
  SELECT * INTO STRICT p FROM finance_native_document_preparations WHERE ledger_id=NEW.ledger_id AND document_id=d.id;
  SELECT * INTO STRICT le FROM finance_native_document_evidence WHERE ledger_id=NEW.ledger_id AND document_id=d.id;
  original_input := CASE WHEN d.kind='invoice' THEN le.rules->'input' ELSE le.rules->'input'->'original' END;
  IF op.action IS DISTINCT FROM d.kind||'.issue' OR op.result_id <> d.id OR p.operation_id <> NEW.preparation_operation_id
    OR op.writer_transaction_id IS DISTINCT FROM pg_current_xact_id()::text
    OR NEW.operation_id=NEW.preparation_operation_id
    OR jsonb_typeof(NEW.artifact) IS DISTINCT FROM 'object'
    OR (NEW.artifact->>'id')::uuid IS NULL OR (NEW.artifact->>'version')::integer IS NULL
    OR (NEW.artifact->>'version')::integer < 1
    OR NEW.artifact->>'sha256' IS NULL OR NEW.artifact->>'sha256' !~ '^[a-f0-9]{64}$'
    OR jsonb_typeof(NEW.selection->'availabilityRecordIds') IS DISTINCT FROM 'array'
    OR jsonb_array_length(NEW.selection->'availabilityRecordIds') NOT BETWEEN 1 AND 100
    OR jsonb_typeof(NEW.selection->'responsibilityRecordIds') IS DISTINCT FROM 'array'
    OR EXISTS(SELECT 1 FROM finance_native_events WHERE ledger_id=NEW.ledger_id AND operation_id=op.id) THEN
    RAISE EXCEPTION 'native finalization must use one exact existing preparation' USING ERRCODE='23514'; END IF;
  SELECT coalesce(max(e.sequence),0) INTO last_legal_sequence FROM finance_native_legal_records fact
    JOIN finance_native_events e ON e.ledger_id=fact.ledger_id AND e.operation_id=fact.operation_id
    WHERE fact.ledger_id=NEW.ledger_id AND (
      (fact.statement->'target'->>'kind'='document' AND fact.document_id=d.id)
      OR (d.kind='invoice' AND fact.statement->'target'->>'kind'='draft'
        AND fact.draft_id=d.source_draft_id AND fact.draft_revision=d.source_draft_revision
        AND fact.statement->'target'->>'contentHash'=p.command->>'expectedDraftHash')
      OR (d.kind='credit' AND fact.statement->'target'->>'kind'='credit_preparation'
        AND fact.document_id=d.original_invoice_id AND fact.statement->'target'->>'commandHash'=p.input_hash));
  IF NEW.selection->>'expectedLegalSequence' IS DISTINCT FROM last_legal_sequence::text THEN
    RAISE EXCEPTION 'stale legal finalization evidence sequence' USING ERRCODE='23514'; END IF;
  FOR selected IN SELECT value::uuid FROM jsonb_array_elements_text(NEW.selection->'availabilityRecordIds') LOOP
    SELECT * INTO STRICT r FROM finance_native_legal_records WHERE ledger_id=NEW.ledger_id AND id=selected;
    IF r.record_kind <> 'availability' OR r.document_id <> d.id
      OR r.statement->'target'->>'kind' IS DISTINCT FROM 'document'
      OR r.statement->'target'->>'evidenceHash' IS DISTINCT FROM d.evidence_hash
      OR r.statement->>'outcome' IS NULL OR r.statement->>'outcome' NOT IN ('transmitted','recipient_available')
      OR r.statement->'artifact' IS DISTINCT FROM NEW.artifact
      OR (r.statement->>'occurredAt')::timestamptz IS NULL
      OR ((r.statement->>'occurredAt')::timestamptz AT TIME ZONE 'UTC')::date <> d.issue_date THEN
      RAISE EXCEPTION 'preparation/download/plans/unknown/effort alone cannot finalize legal issue' USING ERRCODE='23514'; END IF;
    earliest := least(earliest,(r.statement->>'occurredAt')::timestamptz AT TIME ZONE 'UTC');
  END LOOP;
  FOR selected IN SELECT value::uuid FROM jsonb_array_elements_text(NEW.selection->'responsibilityRecordIds') LOOP
    SELECT * INTO STRICT r FROM finance_native_legal_records WHERE ledger_id=NEW.ledger_id AND id=selected;
    IF r.record_kind <> 'responsibility'
      OR r.statement->>'referenceId' IS DISTINCT FROM original_input->'facts'->>'accountingResponsibilityReference'
      OR NOT ((r.statement->'target'->>'kind'='document' AND r.document_id=d.id)
        OR (d.kind='invoice' AND r.statement->'target'->>'kind'='draft'
          AND r.draft_id=d.source_draft_id AND r.draft_revision=d.source_draft_revision
          AND r.statement->'target'->>'contentHash'=p.command->>'expectedDraftHash')
        OR (d.kind='credit' AND r.statement->'target'->>'kind'='credit_preparation'
          AND r.document_id=d.original_invoice_id AND r.statement->'target'->>'commandHash'=p.input_hash))
      OR r.statement->>'role'=ANY(roles) THEN
      RAISE EXCEPTION 'native finalization responsibility target/role mismatch' USING ERRCODE='23514'; END IF;
    roles := array_append(roles,r.statement->>'role'); role_count := role_count+1;
  END LOOP;
  IF (original_input->'issuer'->>'issuingCountryCode'='CZ' AND (role_count <> 2
      OR NOT (roles @> ARRAY['transaction_responsible','accounting_entry_responsible'])))
    OR (original_input->'issuer'->>'issuingCountryCode'<>'CZ' AND role_count<>0)
    OR earliest IS NULL OR NEW.issue_occurred_at IS DISTINCT FROM earliest THEN
    RAISE EXCEPTION 'native finalization requires both Czech roles and actual issue instant' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_retained_files_no_truncate BEFORE TRUNCATE ON finance_retained_files
  EXECUTE FUNCTION finance_native_legal_no_truncate();
CREATE TRIGGER finance_retained_document_no_truncate BEFORE TRUNCATE ON finance_retained_document_custody
  EXECUTE FUNCTION finance_native_legal_no_truncate();
