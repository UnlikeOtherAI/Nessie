-- Parent revision after Maxis probe 15 refused original hash
-- 4867784f47a4a0dfcdccd73e787067795235769f8c3ec42e7a4c9cda67cf4e45 at position 9180 (42601).
-- Original file and failed database are preserved. This revision only parenthesizes CASE in IF.
-- UNAPPLIED / UNACCEPTED. Run only on the parent's exclusive candidate database.
-- Prerequisites: initial ledger + core-evidence candidates, six legal actions in the operation
-- CHECK, finance_native_receipt_complete target map => legal_records, and kernel requirements.
-- This file does not rewrite shared candidates, canonical migrations or failed history.
CREATE TABLE finance_native_legal_records (
  id UUID PRIMARY KEY,
  ledger_id UUID NOT NULL,
  document_id UUID,
  draft_id UUID,
  draft_revision INTEGER,
  target_hash TEXT NOT NULL,
  record_kind TEXT NOT NULL,
  attempt_id UUID,
  attempt_revision INTEGER NOT NULL,
  statement JSONB NOT NULL,
  source JSONB NOT NULL,
  source_attachment_id UUID NOT NULL,
  operation_id UUID NOT NULL,
  known_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT native_legal_ledger_fk FOREIGN KEY (ledger_id)
    REFERENCES finance_native_ledgers(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT native_legal_document_fk FOREIGN KEY (ledger_id,document_id)
    REFERENCES finance_native_documents(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT native_legal_draft_event_fk FOREIGN KEY (draft_id,draft_revision)
    REFERENCES finance_draft_events(draft_id,revision) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT native_legal_source_fk FOREIGN KEY (source_attachment_id)
    REFERENCES attachments(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT native_legal_operation_fk FOREIGN KEY (ledger_id,operation_id)
    REFERENCES finance_native_operations(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT finance_native_legal_records_shape CHECK (
    target_hash ~ '^[a-f0-9]{64}$' AND attempt_revision > 0
    AND record_kind IN ('availability','responsibility','retention')
    AND (record_kind='availability' OR attempt_revision=1)
    AND jsonb_typeof(statement) = 'object' AND jsonb_typeof(source) = 'object'
    AND (record_kind='availability')=(attempt_id IS NOT NULL)
    AND ((draft_id IS NOT NULL AND draft_revision > 0 AND document_id IS NULL)
      OR (draft_id IS NULL AND draft_revision IS NULL AND document_id IS NOT NULL)))
);
CREATE UNIQUE INDEX finance_native_legal_records_ledger_id_operation_id_key
  ON finance_native_legal_records(ledger_id,operation_id);
CREATE UNIQUE INDEX native_legal_attempt_revision_key
  ON finance_native_legal_records(ledger_id,attempt_id,attempt_revision);
CREATE INDEX finance_native_legal_records_ledger_id_target_hash_id_idx
  ON finance_native_legal_records(ledger_id,target_hash,id);

CREATE FUNCTION finance_native_legal_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  op finance_native_operations; scope finance_native_ledgers; doc finance_native_documents;
  previous finance_native_legal_records; file attachments; draft finance_draft_events;
  s JSONB; t JSONB; actual TIMESTAMPTZ; expected TEXT; country TEXT;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable native legal record'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  SELECT * INTO STRICT op FROM finance_native_operations WHERE ledger_id=NEW.ledger_id AND id=NEW.operation_id;
  SELECT * INTO STRICT scope FROM finance_native_ledgers WHERE id=NEW.ledger_id;
  SELECT * INTO STRICT file FROM attachments WHERE id=NEW.source_attachment_id FOR SHARE;
  s := NEW.statement; t := s->'target';
  IF s->>'kind' IS DISTINCT FROM NEW.record_kind
    OR jsonb_typeof(t) IS DISTINCT FROM 'object'
    OR NEW.source->>'attachmentId' IS DISTINCT FROM file.id::text
    OR NEW.source->>'sha256' IS NULL OR NEW.source->>'sha256' !~ '^[a-f0-9]{64}$'
    OR file.organization_id <> scope.organization_id OR file.removed_at IS NOT NULL
    OR file.mime <> 'application/json' OR file.size_bytes NOT BETWEEN 2 AND 32768
    OR op.writer_transaction_id IS DISTINCT FROM pg_current_xact_id()::text
    OR op.result_id <> NEW.id OR op.agent_id IS NOT NULL
    OR EXISTS (SELECT 1 FROM finance_native_events WHERE ledger_id=NEW.ledger_id AND operation_id=op.id) THEN
    RAISE EXCEPTION 'native legal source/operation mismatch' USING ERRCODE='23514'; END IF;
  IF (NEW.source->'source'->>'kind'='message' AND NEW.source->'source'->>'id'=file.message_id::text)
    OR (NEW.source->'source'->>'kind'='email' AND NEW.source->'source'->>'id'=file.email_message_id::text)
    OR (NEW.source->'source'->>'kind'='clients_message' AND NEW.source->'source'->>'id'=file.comms_message_id::text)
    OR (NEW.source->'source'->>'kind'='ticket' AND NEW.source->'source'->>'id'=file.task_id::text)
    OR (NEW.source->'source'->>'kind'='executor_command' AND NEW.source->'source'->>'id'=file.executor_command_id::text)
  THEN NULL; ELSE RAISE EXCEPTION 'native legal source holder mismatch' USING ERRCODE='23514'; END IF;
  IF t->>'kind'='draft' THEN
    SELECT * INTO STRICT draft FROM finance_draft_events WHERE draft_id=NEW.draft_id AND revision=NEW.draft_revision;
    IF NEW.record_kind <> 'responsibility' OR t->>'draftId' IS DISTINCT FROM NEW.draft_id::text
      OR t->>'revision' IS DISTINCT FROM NEW.draft_revision::text OR t->>'contentHash' IS DISTINCT FROM draft.content_hash
      OR draft.organization_id <> scope.organization_id OR draft.team_id <> scope.team_id THEN
      RAISE EXCEPTION 'native legal draft scope mismatch' USING ERRCODE='23514'; END IF;
    expected := 'invoice';
  ELSIF t->>'kind' IN ('document','credit_preparation') THEN
    SELECT * INTO STRICT doc FROM finance_native_documents WHERE ledger_id=NEW.ledger_id AND id=NEW.document_id;
    IF t->>'kind'='credit_preparation' THEN
      IF NEW.record_kind <> 'responsibility' OR doc.kind <> 'invoice'
        OR t->>'originalInvoiceId' IS DISTINCT FROM doc.id::text
        OR t->>'commandHash' IS NULL OR t->>'commandHash' !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'native credit preparation mismatch' USING ERRCODE='23514'; END IF;
      expected := 'credit';
    ELSE
      IF t->>'documentId' IS DISTINCT FROM doc.id::text OR t->>'documentKind' IS DISTINCT FROM doc.kind
        OR t->>'version' IS DISTINCT FROM '1' OR t->>'evidenceHash' IS DISTINCT FROM doc.evidence_hash THEN
        RAISE EXCEPTION 'native legal document mismatch' USING ERRCODE='23514'; END IF;
      expected := doc.kind;
    END IF;
    SELECT configuration->>'issuingCountryCode' INTO STRICT country FROM finance_native_issuer_versions
      WHERE ledger_id=doc.ledger_id AND issuer_id=doc.issuer_id AND version=doc.issuer_version;
  ELSE RAISE EXCEPTION 'native legal target missing' USING ERRCODE='23514'; END IF;
  expected := expected || CASE NEW.record_kind WHEN 'availability' THEN '.availability.record'
    WHEN 'responsibility' THEN '.responsibility.record' ELSE '.retention.extend' END;
  IF op.action IS DISTINCT FROM expected THEN RAISE EXCEPTION 'native legal action mismatch' USING ERRCODE='23514'; END IF;
  IF NEW.record_kind='responsibility' THEN
    -- The native authenticated acceptance is now, never a caller-supplied signing timestamp.
    actual := clock_timestamp();
    IF s->>'role' IS NULL OR s->>'role' NOT IN ('transaction_responsible','accounting_entry_responsible')
      OR s->>'referenceId' IS NULL OR (s->>'referenceId')::uuid IS NULL
      OR s->>'subject' IS DISTINCT FROM op.human_subject
      OR s->>'signature' IS DISTINCT FROM 'authenticated_application_record'
      OR s->>'declaration' IS DISTINCT FROM 'accepted' OR coalesce(length(s->>'statement'),0) NOT BETWEEN 1 AND 2000
      OR EXISTS (SELECT 1 FROM finance_native_legal_records r WHERE r.ledger_id=NEW.ledger_id
        AND r.target_hash=NEW.target_hash AND r.record_kind='responsibility'
        AND r.statement->>'role'=s->>'role' AND r.statement->>'referenceId'=s->>'referenceId') THEN
      RAISE EXCEPTION 'native legal responsibility requires retained human signature record' USING ERRCODE='23514'; END IF;
  ELSIF NEW.record_kind='availability' THEN
    IF t->>'kind' IS DISTINCT FROM 'document' OR s->>'attemptId' IS DISTINCT FROM NEW.attempt_id::text
      OR jsonb_typeof(s->'artifact') IS DISTINCT FROM 'object'
      OR (s->'artifact'->>'id')::uuid IS NULL OR (s->'artifact'->>'version')::integer < 1
      OR s->'artifact'->>'sha256' IS NULL OR s->'artifact'->>'sha256' !~ '^[a-f0-9]{64}$'
      OR coalesce(length(s->'recipient'->>'destination'),0) NOT BETWEEN 1 AND 500
      OR s->'recipient'->>'economicDebtorHash' IS NULL
      OR s->'recipient'->>'economicDebtorHash' !~ '^[a-f0-9]{64}$'
      OR coalesce(length(s->>'observation'),0) NOT BETWEEN 1 AND 2000 THEN
      RAISE EXCEPTION 'native availability requires exact artifact recipient and observation' USING ERRCODE='23514'; END IF;
    IF s->>'method'='planned' THEN
      IF s->'occurredAt' IS DISTINCT FROM 'null'::jsonb OR (s->>'plannedFor')::timestamptz IS NULL THEN
        RAISE EXCEPTION 'planned availability is not an occurrence' USING ERRCODE='23514'; END IF;
    ELSE
      actual := (s->>'occurredAt')::timestamptz;
      IF s->'plannedFor' IS DISTINCT FROM 'null'::jsonb THEN
        RAISE EXCEPTION 'actual availability is not planned' USING ERRCODE='23514'; END IF;
    END IF;
    IF s->>'outcome' IN ('failed','unknown') OR s->>'outcome'=(CASE s->>'method'
      WHEN 'preparation' THEN 'prepared' WHEN 'issuer_download' THEN 'downloaded'
      WHEN 'planned' THEN 'planned' WHEN 'existing_transmission' THEN 'transmitted'
      WHEN 'recipient_availability' THEN 'recipient_available'
      WHEN 'reasonable_recipient_effort' THEN 'effort_recorded' END)
    THEN NULL; ELSE RAISE EXCEPTION 'unsupported legal outcome' USING ERRCODE='23514'; END IF;
    SELECT * INTO previous FROM finance_native_legal_records WHERE ledger_id=NEW.ledger_id
      AND attempt_id=NEW.attempt_id ORDER BY attempt_revision DESC LIMIT 1;
    IF NEW.attempt_revision <> coalesce(previous.attempt_revision,0)+1
      OR (previous.id IS NOT NULL AND (previous.target_hash <> NEW.target_hash
        OR previous.statement->'artifact' IS DISTINCT FROM s->'artifact'
        OR previous.statement->'recipient' IS DISTINCT FROM s->'recipient'
        OR previous.statement->>'method' IS DISTINCT FROM s->>'method'
        OR previous.statement->>'outcome' NOT IN ('failed','unknown'))) THEN
      RAISE EXCEPTION 'native legal attempt revision/identity/finality mismatch' USING ERRCODE='23514'; END IF;
  ELSE
    actual := (s->>'occurredAt')::timestamptz;
    IF s->>'reason' IS NULL OR s->>'reason' NOT IN
      ('statutory_extension','legal_hold','unpaid_cz_claim','cz_claim_settled')
      OR coalesce(length(s->>'explanation'),0) NOT BETWEEN 1 AND 2000
      OR (s->>'retainThrough' IS NOT NULL AND (s->>'retainThrough')::date <
        (SELECT minimum_retain_through FROM finance_native_document_evidence WHERE ledger_id=NEW.ledger_id AND document_id=doc.id))
      OR (s->>'reason'='statutory_extension' AND s->>'retainThrough' IS NULL) THEN
      RAISE EXCEPTION 'native legal retention cannot shorten floor' USING ERRCODE='23514'; END IF;
    IF s->>'reason' IN ('unpaid_cz_claim','cz_claim_settled') THEN
      IF country IS DISTINCT FROM 'CZ' OR (s->>'claimReference')::uuid IS NULL THEN
        RAISE EXCEPTION 'native Czech claim requires exact scope' USING ERRCODE='23514'; END IF;
      IF EXISTS (SELECT 1 FROM finance_native_legal_records r WHERE r.ledger_id=NEW.ledger_id
        AND r.target_hash=NEW.target_hash AND r.statement->>'kind'='retention'
        AND r.statement->>'claimReference'=s->>'claimReference'
        AND (r.statement->>'reason'='cz_claim_settled' OR (r.statement->>'occurredAt')::timestamptz > actual)) THEN
        RAISE EXCEPTION 'native claim settlement is final' USING ERRCODE='23514'; END IF;
      IF s->>'reason'='cz_claim_settled' AND (
        (s->>'settlementPeriodEnd')::date IS NULL OR (s->>'retainThrough')::date IS NULL
        OR (s->>'settlementPeriodEnd')::date < actual::date
        OR (s->>'retainThrough')::date < (s->>'settlementPeriodEnd')::date
        OR NOT EXISTS (SELECT 1 FROM finance_native_legal_records r WHERE r.ledger_id=NEW.ledger_id
          AND r.target_hash=NEW.target_hash AND r.statement->>'reason'='unpaid_cz_claim'
          AND r.statement->>'claimReference'=s->>'claimReference')) THEN
        RAISE EXCEPTION 'Czech claim settlement must extend retention through settlement period' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  IF (NEW.record_kind <> 'availability' OR s->>'method' <> 'planned') AND (actual IS NULL OR actual > clock_timestamp()) THEN
    RAISE EXCEPTION 'native legal occurrence cannot be missing or future' USING ERRCODE='23514'; END IF;
  NEW.known_at := clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $$;
CREATE TRIGGER finance_native_legal_guard BEFORE INSERT OR UPDATE OR DELETE
  ON finance_native_legal_records FOR EACH ROW EXECUTE FUNCTION finance_native_legal_guard();
CREATE FUNCTION finance_native_legal_no_truncate() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'immutable native legal history'; END $$;
CREATE TRIGGER finance_native_legal_no_truncate BEFORE TRUNCATE
  ON finance_native_legal_records EXECUTE FUNCTION finance_native_legal_no_truncate();

-- The original event allocator still assigns sequence/known_at. Actual occurrences keep their own
-- effective instant; preparation/download/plans never gain a customer-availability meaning.
CREATE FUNCTION finance_native_legal_event_time() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE s JSONB; occurred TIMESTAMPTZ;
BEGIN
  IF NEW.kind NOT IN ('invoice.availability.record','credit.availability.record',
    'invoice.responsibility.record','credit.responsibility.record',
    'invoice.retention.extend','credit.retention.extend') THEN RETURN NEW; END IF;
  SELECT statement INTO STRICT s FROM finance_native_legal_records
    WHERE ledger_id=NEW.ledger_id AND operation_id=NEW.operation_id AND id=NEW.entity_id;
  IF s->>'kind'='responsibility' THEN occurred := NEW.known_at AT TIME ZONE 'UTC';
  ELSE occurred := (s->>'occurredAt')::timestamptz; END IF;
  NEW.effective_at := coalesce(occurred AT TIME ZONE 'UTC',NEW.known_at);
  IF NEW.effective_at > NEW.known_at THEN
    RAISE EXCEPTION 'future legal observation cannot alter history' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER zz_finance_native_legal_event_time BEFORE INSERT ON finance_native_events
  FOR EACH ROW EXECUTE FUNCTION finance_native_legal_event_time();
