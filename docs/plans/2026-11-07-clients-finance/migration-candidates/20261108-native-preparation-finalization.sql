-- UNAPPLIED / UNACCEPTED: after the legal-lifecycle candidate, with parent shared action/
-- document/evidence/receipt guards and financial reader changes described in finance-native-legal.md.
-- Does not classify old synthetic invoice.issue rows as legally issued or rewrite any history.
CREATE TABLE finance_native_document_preparations (
  document_id UUID PRIMARY KEY, ledger_id UUID NOT NULL, operation_id UUID NOT NULL,
  command JSONB NOT NULL, input_hash TEXT NOT NULL CHECK(input_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT native_preparation_document_fk FOREIGN KEY (ledger_id,document_id)
    REFERENCES finance_native_documents(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT native_preparation_operation_fk FOREIGN KEY (ledger_id,operation_id)
    REFERENCES finance_native_operations(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT native_preparation_command_shape CHECK(jsonb_typeof(command)='object')
);
CREATE UNIQUE INDEX native_preparation_operation_key ON finance_native_document_preparations(ledger_id,operation_id);
CREATE UNIQUE INDEX native_preparation_document_operation_key
  ON finance_native_document_preparations(ledger_id,document_id,operation_id);
CREATE TABLE finance_native_legal_finalizations (
  document_id UUID PRIMARY KEY, ledger_id UUID NOT NULL, preparation_operation_id UUID NOT NULL,
  operation_id UUID NOT NULL, artifact JSONB NOT NULL, selection JSONB NOT NULL,
  issue_occurred_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT native_finalization_document_fk FOREIGN KEY (ledger_id,document_id)
    REFERENCES finance_native_documents(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT native_finalization_preparation_fk FOREIGN KEY (ledger_id,document_id,preparation_operation_id)
    REFERENCES finance_native_document_preparations(ledger_id,document_id,operation_id)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT native_finalization_operation_fk FOREIGN KEY (ledger_id,operation_id)
    REFERENCES finance_native_operations(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX native_finalization_operation_key ON finance_native_legal_finalizations(ledger_id,operation_id);

CREATE UNIQUE INDEX native_finalization_preparation_key
  ON finance_native_legal_finalizations(ledger_id,document_id,preparation_operation_id);

CREATE FUNCTION finance_native_preparation_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE op finance_native_operations; d finance_native_documents;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable native document preparation'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  SELECT * INTO STRICT op FROM finance_native_operations WHERE ledger_id=NEW.ledger_id AND id=NEW.operation_id;
  SELECT * INTO STRICT d FROM finance_native_documents WHERE ledger_id=NEW.ledger_id AND id=NEW.document_id;
  IF op.action IS DISTINCT FROM d.kind||'.prepare' OR d.operation_id <> op.id OR op.result_id <> d.id
    OR op.writer_transaction_id IS DISTINCT FROM pg_current_xact_id()::text
    OR NEW.input_hash IS DISTINCT FROM op.input_hash
    OR NEW.command->>'contractVersion' IS DISTINCT FROM '1'
    OR NEW.command->>'ledgerId' IS DISTINCT FROM NEW.ledger_id::text
    OR NEW.command->>'key' IS DISTINCT FROM op.key::text
    OR NEW.command->>'seriesId' IS DISTINCT FROM d.series_id::text
    OR EXISTS(SELECT 1 FROM finance_native_events WHERE ledger_id=NEW.ledger_id AND operation_id=op.id) THEN
    RAISE EXCEPTION 'native preparation requires exact original document operation' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_native_preparation_guard BEFORE INSERT OR UPDATE OR DELETE
  ON finance_native_document_preparations FOR EACH ROW EXECUTE FUNCTION finance_native_preparation_guard();
CREATE TRIGGER finance_native_preparation_no_truncate BEFORE TRUNCATE ON finance_native_document_preparations
  EXECUTE FUNCTION finance_native_legal_no_truncate();

CREATE FUNCTION finance_native_preparation_required() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM finance_native_operations WHERE ledger_id=NEW.ledger_id
    AND id=NEW.operation_id AND action IN ('invoice.prepare','credit.prepare'))
    AND NOT EXISTS(SELECT 1 FROM finance_native_document_preparations WHERE ledger_id=NEW.ledger_id
      AND document_id=NEW.id AND operation_id=NEW.operation_id) THEN
    RAISE EXCEPTION 'numbered native preparation requires its full original command' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_native_preparation_required AFTER INSERT ON finance_native_documents
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_preparation_required();

CREATE FUNCTION finance_native_finalization_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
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
  SELECT coalesce(max(e.sequence),0) INTO last_legal_sequence FROM finance_native_legal_records r
    JOIN finance_native_events e ON e.ledger_id=r.ledger_id AND e.operation_id=r.operation_id
    WHERE r.ledger_id=NEW.ledger_id AND (
      (r.statement->'target'->>'kind'='document' AND r.document_id=d.id)
      OR (d.kind='invoice' AND r.statement->'target'->>'kind'='draft'
        AND r.draft_id=d.source_draft_id AND r.draft_revision=d.source_draft_revision
        AND r.statement->'target'->>'contentHash'=p.command->>'expectedDraftHash')
      OR (d.kind='credit' AND r.statement->'target'->>'kind'='credit_preparation'
        AND r.document_id=d.original_invoice_id AND r.statement->'target'->>'commandHash'=p.input_hash));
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
CREATE TRIGGER finance_native_finalization_guard BEFORE INSERT OR UPDATE OR DELETE
  ON finance_native_legal_finalizations FOR EACH ROW EXECUTE FUNCTION finance_native_finalization_guard();
CREATE TRIGGER finance_native_finalization_no_truncate BEFORE TRUNCATE ON finance_native_legal_finalizations
  EXECUTE FUNCTION finance_native_legal_no_truncate();
CREATE FUNCTION finance_native_finalization_event_time() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind IN ('invoice.issue','credit.issue') THEN
    SELECT issue_occurred_at INTO STRICT NEW.effective_at FROM finance_native_legal_finalizations
      WHERE ledger_id=NEW.ledger_id AND operation_id=NEW.operation_id AND document_id=NEW.entity_id;
    IF NEW.effective_at > NEW.known_at THEN RAISE EXCEPTION 'future native legal issue' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER zzz_finance_native_finalization_event_time BEFORE INSERT ON finance_native_events
  FOR EACH ROW EXECUTE FUNCTION finance_native_finalization_event_time();
