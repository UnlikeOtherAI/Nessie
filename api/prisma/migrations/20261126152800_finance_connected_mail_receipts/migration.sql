-- A Finance attempt binds one numbered original to its reviewed, single-recipient
-- envelope before invoking the existing mailbox send claim. Disconnecting a
-- mailbox can retire its credentials and actions without erasing Finance evidence.
CREATE TABLE finance_native_mail_attempts (
  id UUID PRIMARY KEY,
  ledger_id UUID NOT NULL,
  document_id UUID NOT NULL,
  artifact_id UUID NOT NULL,
  pdf_format TEXT GENERATED ALWAYS AS ('pdf'::text) STORED,
  pdf_sha256 TEXT NOT NULL CHECK (pdf_sha256 ~ '^[a-f0-9]{64}$'),
  debtor_hash TEXT NOT NULL CHECK (debtor_hash ~ '^[a-f0-9]{64}$'),
  mail_fingerprint TEXT NOT NULL CHECK (mail_fingerprint ~ '^[a-f0-9]{64}$'),
  sender_id UUID NOT NULL,
  sender TEXT NOT NULL CHECK (length(sender) BETWEEN 3 AND 320),
  recipient TEXT NOT NULL CHECK (length(recipient) BETWEEN 3 AND 320),
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 500),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  sender_user_id UUID NOT NULL,
  UNIQUE (ledger_id, document_id),
  FOREIGN KEY (ledger_id, document_id) REFERENCES finance_native_document_preparations(ledger_id, document_id),
  FOREIGN KEY (artifact_id, pdf_format) REFERENCES finance_native_artifact_outputs(artifact_id, format)
);

-- Persist the dispatch boundary independently of a mailbox's disposable history.
CREATE TABLE finance_native_mail_dispatches (
  attempt_id UUID PRIMARY KEY REFERENCES finance_native_mail_attempts(id),
  admitted_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE finance_native_mail_receipts (
  attempt_id UUID PRIMARY KEY REFERENCES finance_native_mail_dispatches(attempt_id),
  send_action_id UUID NOT NULL UNIQUE,
  message_id TEXT NOT NULL CHECK (length(message_id) BETWEEN 1 AND 500),
  observed_at TIMESTAMP(3) NOT NULL,
  smtp_reply BYTEA NOT NULL CHECK (octet_length(smtp_reply) BETWEEN 5 AND 8192)
);

CREATE TABLE finance_native_mail_receipt_files (
  attempt_id UUID PRIMARY KEY REFERENCES finance_native_mail_receipts(attempt_id),
  attachment_id UUID NOT NULL UNIQUE REFERENCES attachments(id),
  sha256 TEXT NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  storage_key TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 2 AND 32768)
);

CREATE FUNCTION finance_native_mail_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable Finance mail evidence' USING ERRCODE='23514';
END $$;

CREATE TRIGGER finance_native_mail_attempts_immutable BEFORE UPDATE OR DELETE ON finance_native_mail_attempts
  FOR EACH ROW EXECUTE FUNCTION finance_native_mail_immutable();
CREATE TRIGGER finance_native_mail_dispatches_immutable BEFORE UPDATE OR DELETE ON finance_native_mail_dispatches
  FOR EACH ROW EXECUTE FUNCTION finance_native_mail_immutable();
CREATE TRIGGER finance_native_mail_receipts_immutable BEFORE UPDATE OR DELETE ON finance_native_mail_receipts
  FOR EACH ROW EXECUTE FUNCTION finance_native_mail_immutable();
CREATE TRIGGER finance_native_mail_receipt_files_immutable BEFORE UPDATE OR DELETE ON finance_native_mail_receipt_files
  FOR EACH ROW EXECUTE FUNCTION finance_native_mail_immutable();
CREATE TRIGGER finance_native_mail_attempts_no_truncate BEFORE TRUNCATE ON finance_native_mail_attempts
  EXECUTE FUNCTION finance_native_mail_immutable();
CREATE TRIGGER finance_native_mail_dispatches_no_truncate BEFORE TRUNCATE ON finance_native_mail_dispatches
  EXECUTE FUNCTION finance_native_mail_immutable();
CREATE TRIGGER finance_native_mail_receipts_no_truncate BEFORE TRUNCATE ON finance_native_mail_receipts
  EXECUTE FUNCTION finance_native_mail_immutable();
CREATE TRIGGER finance_native_mail_receipt_files_no_truncate BEFORE TRUNCATE ON finance_native_mail_receipt_files
  EXECUTE FUNCTION finance_native_mail_immutable();

CREATE FUNCTION finance_native_mail_validate_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  matched BOOLEAN;
BEGIN
  PERFORM finance_native_lock(NEW.ledger_id);
  SELECT EXISTS(
    SELECT 1 FROM finance_native_documents d
    JOIN finance_native_ledgers l ON l.id=d.ledger_id
    JOIN finance_native_artifacts a ON a.ledger_id=l.id AND a.document_id=d.id AND a.id=NEW.artifact_id
    JOIN finance_native_artifact_outputs o ON o.artifact_id=a.id AND o.format='pdf' AND o.sha256=NEW.pdf_sha256
    JOIN mailbox_connections m ON m.id=NEW.sender_id AND m.organization_id=l.organization_id AND m.team_id=l.team_id
    WHERE d.ledger_id=NEW.ledger_id AND d.id=NEW.document_id AND a.document_version=1
      AND d.number=NEW.subject AND lower(d.content->'deliveryContact'->'email'->>'value')=NEW.recipient
      AND m.address=NEW.sender AND m.owner_user_id IS NULL AND NOT m.clients_only AND m.status='active'
      AND NOT EXISTS (SELECT 1 FROM comms_endpoints e WHERE e.mailbox_connection_id=m.id)
  ) INTO matched;
  IF NOT matched THEN
    RAISE EXCEPTION 'Finance mail must bind the exact numbered PDF, saved recipient and active team sender'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_native_mail_attempts_validate BEFORE INSERT ON finance_native_mail_attempts
  FOR EACH ROW EXECUTE FUNCTION finance_native_mail_validate_attempt();

CREATE FUNCTION finance_native_mail_validate_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF substring(NEW.smtp_reply FROM 1 FOR 3) <> convert_to('250','UTF8') OR NOT EXISTS (
    SELECT 1 FROM finance_native_mail_attempts b
    JOIN finance_native_ledgers l ON l.id=b.ledger_id
    JOIN mailbox_send_actions a ON a.id=NEW.send_action_id AND a.connection_id=b.sender_id
      AND a.organization_id=l.organization_id AND a.owner_user_id=b.sender_user_id AND a.client_request_id=b.id
      AND a.content_fingerprint=b.mail_fingerprint
    WHERE b.id=NEW.attempt_id AND a.state='sent' AND a.sent_at=NEW.observed_at AND a.message_id=NEW.message_id
  ) THEN
    RAISE EXCEPTION 'Finance mail receipt requires the matching completed SMTP dispatch and observed acceptance'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_native_mail_receipts_validate BEFORE INSERT ON finance_native_mail_receipts
  FOR EACH ROW EXECUTE FUNCTION finance_native_mail_validate_receipt();

CREATE OR REPLACE FUNCTION finance_validate_smtp_legal_record(record finance_native_legal_records)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  s JSONB := record.statement;
  b finance_native_mail_attempts;
  r finance_native_mail_receipts;
  f finance_native_mail_receipt_files;
BEGIN
  SELECT * INTO STRICT b FROM finance_native_mail_attempts WHERE id=record.attempt_id
    AND ledger_id=record.ledger_id AND document_id=record.document_id;
  SELECT * INTO STRICT r FROM finance_native_mail_receipts WHERE attempt_id=b.id;
  SELECT * INTO STRICT f FROM finance_native_mail_receipt_files WHERE attempt_id=b.id;
  IF record.source->'source'->>'id' IS DISTINCT FROM b.id::text
    OR record.source->>'sha256' IS DISTINCT FROM f.sha256 OR record.source_attachment_id<>f.attachment_id
    OR record.record_kind<>'availability' OR record.attempt_revision<>1
    OR s->>'method' IS DISTINCT FROM 'existing_transmission' OR s->>'outcome' IS DISTINCT FROM 'transmitted'
    OR s->'artifact' IS DISTINCT FROM jsonb_build_object('id',b.artifact_id,'version',1,'sha256',b.pdf_sha256)
    OR s->'recipient' IS DISTINCT FROM jsonb_build_object('destination',b.recipient,'economicDebtorHash',b.debtor_hash)
    OR (s->>'occurredAt')::timestamptz IS DISTINCT FROM (r.observed_at AT TIME ZONE 'UTC')
  THEN RAISE EXCEPTION 'Finance transmission statement must describe the exact retained SMTP receipt'
      USING ERRCODE='23514';
  END IF;
END $$;

-- Preserve every original legal guard clause and add the independently
-- validated source holder. Refuse the migration if that clause has changed.
DO $$
DECLARE
  previous TEXT := pg_get_functiondef('finance_native_legal_guard()'::regprocedure);
  anchor TEXT := $anchor$  THEN NULL; ELSE RAISE EXCEPTION 'native legal source holder mismatch'$anchor$;
  holder TEXT := $holder$    OR (NEW.source->'source'->>'kind'='smtp_receipt' AND NEW.source->'source'->>'id'=NEW.attempt_id::text)
$holder$;
BEGIN
  IF length(previous) - length(replace(previous, anchor, '')) <> length(anchor) THEN
    RAISE EXCEPTION 'unexpected Finance legal source holder guard';
  END IF;
  EXECUTE replace(previous, anchor, holder || anchor);
END $$;

CREATE FUNCTION finance_native_mail_validate_receipt_file() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM finance_native_mail_attempts b
    JOIN finance_native_ledgers l ON l.id=b.ledger_id
    JOIN attachments f ON f.id=NEW.attachment_id AND f.organization_id=l.organization_id
      AND f.storage_key=NEW.storage_key AND f.size_bytes=NEW.size_bytes
    WHERE b.id=NEW.attempt_id AND f.mime='application/json' AND f.removed_at IS NULL
      AND f.uploader_id IS NULL AND f.message_id IS NULL AND f.knowledge_page_id IS NULL
      AND f.email_message_id IS NULL AND f.comms_message_id IS NULL AND f.task_id IS NULL
      AND f.executor_command_id IS NULL
  ) THEN RAISE EXCEPTION 'Finance receipt must retain a private original in the owning organisation'
      USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_native_mail_receipt_files_validate BEFORE INSERT ON finance_native_mail_receipt_files
  FOR EACH ROW EXECUTE FUNCTION finance_native_mail_validate_receipt_file();

CREATE FUNCTION finance_native_mail_protect_receipt_attachment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM finance_native_mail_receipt_files WHERE attachment_id=OLD.id) THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'retained Finance mail acknowledgement' USING ERRCODE='23514'; END IF;
    IF NEW.storage_key IS DISTINCT FROM OLD.storage_key OR NEW.mime IS DISTINCT FROM OLD.mime
      OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.uploader_id IS DISTINCT FROM OLD.uploader_id OR NEW.message_id IS DISTINCT FROM OLD.message_id
      OR NEW.knowledge_page_id IS DISTINCT FROM OLD.knowledge_page_id
      OR NEW.email_message_id IS DISTINCT FROM OLD.email_message_id
      OR NEW.comms_message_id IS DISTINCT FROM OLD.comms_message_id OR NEW.task_id IS DISTINCT FROM OLD.task_id
      OR NEW.executor_command_id IS DISTINCT FROM OLD.executor_command_id OR NEW.removed_at IS DISTINCT FROM OLD.removed_at
    THEN RAISE EXCEPTION 'retained Finance mail acknowledgement' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TRIGGER finance_native_mail_protect_receipt_attachment BEFORE UPDATE OR DELETE ON attachments
  FOR EACH ROW EXECUTE FUNCTION finance_native_mail_protect_receipt_attachment();
