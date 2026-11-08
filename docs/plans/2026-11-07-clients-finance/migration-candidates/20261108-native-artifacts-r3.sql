-- Parent syntax revision after Maxis probe 17 refused artifacts-r2 hash
-- aac5548f74cc360d7b8722f592938ccc76400fb5ff02173c8d24e0b0bd7dd8e5 at position 11385 (42601).
-- Retains the quote repair and parenthesizes the MIME CASE expression. Earlier failures remain retained.
-- Unapplied section-08 candidate. Parent verifies with initial/core candidates on Maxis.
-- No issuance/event/action enum changes. Retention is conservative: no artifact erasure path.

CREATE TABLE finance_native_artifact_source_files (
  ledger_id UUID NOT NULL, document_id UUID NOT NULL,
  attachment_id UUID NOT NULL REFERENCES attachments(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  source JSONB NOT NULL, storage_key TEXT NOT NULL, size_bytes BIGINT NOT NULL CHECK (size_bytes>=0),
  CONSTRAINT finance_native_artifact_source_files_pkey PRIMARY KEY (ledger_id,document_id,attachment_id),
  CONSTRAINT finance_native_artifact_source_files_ledger_id_document_id_fkey FOREIGN KEY (ledger_id,document_id)
    REFERENCES finance_native_documents(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE FUNCTION finance_native_artifact_source_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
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
    OR op.action NOT IN ('invoice.issue','credit.issue') OR f.organization_id IS DISTINCT FROM org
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
CREATE TRIGGER finance_native_artifact_source_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_artifact_source_files
  FOR EACH ROW EXECUTE FUNCTION finance_native_artifact_source_guard();

CREATE TABLE finance_native_artifacts (
  id UUID PRIMARY KEY, ledger_id UUID NOT NULL, document_id UUID NOT NULL,
  document_version INTEGER NOT NULL CHECK (document_version=1),
  render_version TEXT NOT NULL CHECK (length(render_version) BETWEEN 1 AND 100),
  locale TEXT NOT NULL CHECK (locale IN ('en-GB','cs-CZ')),
  input_hash TEXT NOT NULL CHECK (input_hash ~ '^[a-f0-9]{64}$'), input JSONB NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT finance_native_artifacts_ledger_id_document_id_fkey FOREIGN KEY (ledger_id,document_id)
    REFERENCES finance_native_documents(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX finance_native_artifacts_identity_key
  ON finance_native_artifacts(ledger_id,document_id,document_version,render_version,locale);
CREATE TABLE finance_native_artifact_outputs (
  artifact_id UUID NOT NULL REFERENCES finance_native_artifacts(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  format TEXT NOT NULL CHECK (format IN ('pdf','html')),
  attachment_id UUID NOT NULL REFERENCES attachments(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  sha256 TEXT NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 1 AND 16777216),
  page_count INTEGER, stored_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT finance_native_artifact_outputs_pkey PRIMARY KEY (artifact_id,format),
  CONSTRAINT finance_native_artifact_page_count CHECK
    ((format='pdf' AND page_count IS NOT NULL AND page_count BETWEEN 1 AND 250) OR (format='html' AND page_count IS NULL))
);
CREATE UNIQUE INDEX finance_native_artifact_outputs_attachment_id_key ON finance_native_artifact_outputs(attachment_id);
CREATE TABLE finance_native_artifact_render_events (
  id UUID PRIMARY KEY, artifact_id UUID NOT NULL REFERENCES finance_native_artifacts(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  format TEXT NOT NULL CHECK (format IN ('pdf','html')), outcome TEXT NOT NULL CHECK (outcome IN ('failed','stored')),
  code TEXT, recorded_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT finance_native_artifact_event_shape CHECK
    ((outcome='failed' AND code IS NOT NULL AND code IN ('invalid_input','unsupported_version','scope_mismatch','inconsistent_snapshot',
      'unsupported_glyph','font_unavailable','render_limit_exceeded','pdf_failed','output_unavailable'))
      OR (outcome='stored' AND code IS NULL))
);
CREATE INDEX finance_native_artifact_render_events_artifact_id_recorded_at_idx
  ON finance_native_artifact_render_events(artifact_id,recorded_at);
CREATE UNIQUE INDEX finance_native_artifact_stored_event_once
  ON finance_native_artifact_render_events(artifact_id,format) WHERE outcome='stored';

-- Parsed inputs use ASCII property names, integer versions and decimal strings, not JSON floats.
CREATE FUNCTION finance_native_artifact_canonical(value JSONB) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE jsonb_typeof(value)
    WHEN 'object' THEN '{' || coalesce((SELECT string_agg(to_jsonb(key)::text || ':'
      || finance_native_artifact_canonical(item),',' ORDER BY key COLLATE "C")
      FROM jsonb_each(value) AS e(key,item)),'') || '}'
    WHEN 'array' THEN '[' || coalesce((SELECT string_agg(finance_native_artifact_canonical(item),',' ORDER BY ord)
      FROM jsonb_array_elements(value) WITH ORDINALITY AS e(item,ord)),'') || ']'
    ELSE value::text END
$$;

CREATE FUNCTION finance_native_artifact_input_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE d finance_native_documents; e finance_native_document_evidence; v JSONB; src JSONB; frozen JSONB; facts JSONB;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_IMMUTABLE'; END IF;
  SELECT * INTO STRICT d FROM finance_native_documents WHERE ledger_id=NEW.ledger_id AND id=NEW.document_id;
  SELECT * INTO STRICT e FROM finance_native_document_evidence WHERE ledger_id=NEW.ledger_id AND document_id=NEW.document_id;
  SELECT configuration INTO STRICT v FROM finance_native_issuer_versions
    WHERE ledger_id=d.ledger_id AND issuer_id=d.issuer_id AND version=d.issuer_version;
  src := NEW.input->'render'->'legalSource'; frozen := src->'document';
  facts := CASE d.kind WHEN 'invoice' THEN e.rules->'input'->'facts' ELSE e.rules->'input'->'original'->'facts' END;
  IF NEW.input_hash IS DISTINCT FROM encode(sha256(convert_to(finance_native_artifact_canonical(NEW.input),'UTF8')),'hex')
    OR NEW.input->'render'->>'renderVersion' IS DISTINCT FROM NEW.render_version
    OR NEW.input->'render'->>'locale' IS DISTINCT FROM NEW.locale
    OR src->>'customerAvailability' IS DISTINCT FROM 'not_asserted'
    OR frozen->>'id' IS DISTINCT FROM d.id::text OR frozen->>'kind' IS DISTINCT FROM d.kind
    OR frozen->>'number' IS DISTINCT FROM d.number OR frozen->>'issueDate' IS DISTINCT FROM to_char(d.issue_date,'YYYY-MM-DD')
    OR frozen->'content' IS DISTINCT FROM d.content OR frozen->'calculation' IS DISTINCT FROM d.calculation
    OR frozen->'issuerConfiguration' IS DISTINCT FROM v OR frozen->'economicDebtor' IS DISTINCT FROM d.economic_debtor
    OR frozen->>'operationId' IS DISTINCT FROM d.operation_id::text
    OR frozen->>'evidenceHash' IS DISTINCT FROM d.evidence_hash
    OR src->'legalEvidence' IS DISTINCT FROM jsonb_build_object('documentId',e.document_id,'operationId',e.operation_id,
      'rules',e.rules,'evidenceHash',e.evidence_hash,'minimumRetainThrough',to_char(e.minimum_retain_through,'YYYY-MM-DD'),
      'legalHold',e.legal_hold,'preparation',e.preparation)
    OR src->'issuerCommercial' IS DISTINCT FROM jsonb_build_object('issuerContact',facts->'issuerContact',
      'czechRegisterEntry',facts->'czechRegisterEntry')
    OR NEW.input->'files' IS DISTINCT FROM (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'attachmentId',attachment_id,'source',source,'storageKey',storage_key,'sizeBytes',size_bytes::text)
      ORDER BY attachment_id),'[]'::jsonb) FROM finance_native_artifact_source_files
      WHERE ledger_id=d.ledger_id AND document_id=d.id)
    OR NOT EXISTS (SELECT 1 FROM finance_native_events WHERE ledger_id=d.ledger_id AND operation_id=d.operation_id)
  THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_INPUT_MISMATCH'; END IF;
  NEW.created_at := clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $$;
CREATE TRIGGER finance_native_artifact_input_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_artifacts
  FOR EACH ROW EXECUTE FUNCTION finance_native_artifact_input_guard();

CREATE FUNCTION finance_native_artifact_output_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE a finance_native_artifacts; f attachments; org UUID;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_IMMUTABLE'; END IF;
  SELECT * INTO STRICT a FROM finance_native_artifacts WHERE id=NEW.artifact_id;
  SELECT organization_id INTO STRICT org FROM finance_native_ledgers WHERE id=a.ledger_id;
  SELECT * INTO STRICT f FROM attachments WHERE id=NEW.attachment_id FOR UPDATE;
  IF f.organization_id IS DISTINCT FROM org OR f.uploader_id IS NOT NULL
    OR f.message_id IS NOT NULL OR f.knowledge_page_id IS NOT NULL OR f.email_message_id IS NOT NULL
    OR f.comms_message_id IS NOT NULL OR f.task_id IS NOT NULL OR f.executor_command_id IS NOT NULL
    OR f.size_bytes IS DISTINCT FROM NEW.byte_length::bigint
    OR f.mime IS DISTINCT FROM (CASE NEW.format WHEN 'pdf' THEN 'application/pdf' ELSE 'text/html; charset=utf-8' END)
    THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_FILE_MISMATCH'; END IF;
  NEW.stored_at := clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $$;
CREATE TRIGGER finance_native_artifact_output_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_artifact_outputs
  FOR EACH ROW EXECUTE FUNCTION finance_native_artifact_output_guard();

CREATE FUNCTION finance_native_artifact_event_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_IMMUTABLE'; END IF;
  IF NEW.outcome='stored' AND NOT EXISTS (SELECT 1 FROM finance_native_artifact_outputs
    WHERE artifact_id=NEW.artifact_id AND format=NEW.format)
    THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_OUTPUT_REQUIRED'; END IF;
  NEW.recorded_at := clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $$;
CREATE TRIGGER finance_native_artifact_event_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_artifact_render_events
  FOR EACH ROW EXECUTE FUNCTION finance_native_artifact_event_guard();

-- Thumbnails may finish; original bytes, name, type, tenancy and holders never move.
CREATE FUNCTION finance_native_artifact_attachment_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM finance_native_artifact_outputs WHERE attachment_id=OLD.id) THEN
    IF TG_OP='DELETE' OR NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.storage_key IS DISTINCT FROM OLD.storage_key OR NEW.mime IS DISTINCT FROM OLD.mime
      OR NEW.filename IS DISTINCT FROM OLD.filename OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
      OR NEW.uploader_id IS DISTINCT FROM OLD.uploader_id OR NEW.message_id IS DISTINCT FROM OLD.message_id
      OR NEW.knowledge_page_id IS DISTINCT FROM OLD.knowledge_page_id OR NEW.email_message_id IS DISTINCT FROM OLD.email_message_id
      OR NEW.comms_message_id IS DISTINCT FROM OLD.comms_message_id OR NEW.task_id IS DISTINCT FROM OLD.task_id
      OR NEW.executor_command_id IS DISTINCT FROM OLD.executor_command_id
      THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_IMMUTABLE'; END IF;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER finance_native_artifact_attachment_guard BEFORE UPDATE OR DELETE ON attachments
  FOR EACH ROW EXECUTE FUNCTION finance_native_artifact_attachment_guard();

-- A new document with file-derived/supplementary evidence must pin the complete original set before commit.
CREATE FUNCTION finance_native_artifact_sources_required() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE rules JSONB; expected TEXT[]; actual TEXT[];
BEGIN
  SELECT e.rules INTO STRICT rules FROM finance_native_document_evidence e
    WHERE e.ledger_id=NEW.ledger_id AND e.document_id=NEW.id;
  SELECT coalesce(array_agg(DISTINCT file->>'attachmentId' ORDER BY file->>'attachmentId'),'{}'::text[])
    INTO expected FROM jsonb_array_elements(coalesce(NEW.content->'evidence','[]'::jsonb)
      || coalesce(rules->'input'->'original'->'draft'->'evidence','[]'::jsonb)) file;
  SELECT coalesce(array_agg(attachment_id::text ORDER BY attachment_id::text),'{}'::text[]) INTO actual
    FROM finance_native_artifact_source_files WHERE ledger_id=NEW.ledger_id AND document_id=NEW.id;
  IF expected IS DISTINCT FROM actual THEN RAISE EXCEPTION 'FINANCE_NATIVE_ARTIFACT_ORIGINAL_SOURCE_REQUIRED'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_native_artifact_sources_required AFTER INSERT ON finance_native_documents
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_artifact_sources_required();
