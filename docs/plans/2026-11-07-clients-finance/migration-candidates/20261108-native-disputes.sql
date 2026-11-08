-- UNAPPLIED / UNACCEPTED. Parent owns composition with shared action/event/receipt dispatch,
-- isolated Maxis execution and the first canonical migration. Never edit the initial/core candidates.
CREATE TABLE finance_native_dispute_protocol (
  singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
  version TEXT NOT NULL CHECK (version='native-disputes-v1'),
  scope TEXT NOT NULL CHECK (scope='recorded_native_only'),
  origin TEXT NOT NULL CHECK (origin='native_ledger_genesis'),
  installed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- No earlier native dispute writer existed. This covers only this recorded protocol, never external facts.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM finance_native_operations WHERE action IN ('dispute.record','dispute.resolve')) THEN
    RAISE EXCEPTION 'cannot assert native dispute origin over unexplained prior actions'; END IF;
END $$;
INSERT INTO finance_native_dispute_protocol(singleton,version,scope,origin)
  VALUES(true,'native-disputes-v1','recorded_native_only','native_ledger_genesis');

CREATE TABLE finance_native_disputes (
  id UUID PRIMARY KEY, ledger_id UUID NOT NULL, invoice_id UUID NOT NULL,
  invoice_evidence_hash TEXT NOT NULL CHECK (invoice_evidence_hash ~ '^[a-f0-9]{64}$'),
  currency TEXT NOT NULL, reviewed_through_sequence BIGINT NOT NULL CHECK (reviewed_through_sequence>0),
  effective_date DATE NOT NULL, reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  evidence JSONB NOT NULL, operation_id UUID NOT NULL,
  UNIQUE(ledger_id,id), UNIQUE(ledger_id,id,invoice_id), UNIQUE(ledger_id,operation_id),
  FOREIGN KEY(ledger_id,invoice_id) REFERENCES finance_native_documents(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  FOREIGN KEY(ledger_id,operation_id) REFERENCES finance_native_operations(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX finance_native_disputes_ledger_id_invoice_id_idx ON finance_native_disputes(ledger_id,invoice_id);
CREATE TABLE finance_native_dispute_components (
  ledger_id UUID NOT NULL, dispute_id UUID NOT NULL, invoice_id UUID NOT NULL,
  line_id TEXT NOT NULL, kind TEXT NOT NULL, component_id TEXT NOT NULL,
  amount DECIMAL(21,3) NOT NULL CHECK (amount>0), PRIMARY KEY(dispute_id,line_id,kind,component_id),
  CHECK ((kind='net' AND component_id='') OR (kind='tax' AND length(component_id) BETWEEN 1 AND 100)),
  FOREIGN KEY(ledger_id,dispute_id,invoice_id) REFERENCES finance_native_disputes(ledger_id,id,invoice_id)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  FOREIGN KEY(invoice_id,line_id,kind,component_id)
    REFERENCES finance_native_document_components(document_id,line_id,kind,component_id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE TABLE finance_native_dispute_resolutions (
  id UUID PRIMARY KEY, ledger_id UUID NOT NULL, dispute_id UUID NOT NULL, invoice_id UUID NOT NULL,
  invoice_evidence_hash TEXT NOT NULL CHECK (invoice_evidence_hash ~ '^[a-f0-9]{64}$'),
  reviewed_through_sequence BIGINT NOT NULL CHECK (reviewed_through_sequence>0), effective_date DATE NOT NULL,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 500), evidence JSONB NOT NULL, operation_id UUID NOT NULL,
  UNIQUE(ledger_id,dispute_id,invoice_id), UNIQUE(ledger_id,operation_id),
  FOREIGN KEY(ledger_id,dispute_id,invoice_id) REFERENCES finance_native_disputes(ledger_id,id,invoice_id)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  FOREIGN KEY(ledger_id,operation_id) REFERENCES finance_native_operations(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE FUNCTION finance_native_dispute_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE op finance_native_operations; d finance_native_disputes; invoice finance_native_documents;
  expected TEXT; target UUID; BEGIN
  IF TG_TABLE_NAME='finance_native_dispute_protocol' OR TG_OP<>'INSERT' THEN
    RAISE EXCEPTION 'immutable native dispute evidence'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  IF TG_TABLE_NAME='finance_native_dispute_components' THEN
    SELECT * INTO STRICT d FROM finance_native_disputes WHERE ledger_id=NEW.ledger_id AND id=NEW.dispute_id;
    SELECT * INTO STRICT op FROM finance_native_operations WHERE ledger_id=d.ledger_id AND id=d.operation_id;
    target:=d.id; expected:='dispute.record';
    IF NEW.invoice_id<>d.invoice_id OR NEW.amount<>round(NEW.amount,finance_native_precision(d.currency)) THEN
      RAISE EXCEPTION 'native dispute component scope/precision mismatch' USING ERRCODE='23514'; END IF;
  ELSE
    SELECT * INTO STRICT op FROM finance_native_operations WHERE ledger_id=NEW.ledger_id AND id=NEW.operation_id;
    SELECT * INTO STRICT invoice FROM finance_native_documents WHERE ledger_id=NEW.ledger_id AND id=NEW.invoice_id;
    IF invoice.kind<>'invoice' OR invoice.evidence_hash<>NEW.invoice_evidence_hash
      OR NEW.reviewed_through_sequence<>(SELECT last_sequence FROM finance_native_ledgers WHERE id=NEW.ledger_id)
      OR NEW.effective_date<invoice.issue_date OR NEW.effective_date>(clock_timestamp() AT TIME ZONE 'UTC')::date
      OR jsonb_typeof(NEW.evidence) IS DISTINCT FROM 'object'
      OR NEW.evidence - ARRAY['kind','reference'] <> '{}'::jsonb
      OR NEW.evidence->>'kind' IS DISTINCT FROM 'human_recorded_statement'
      OR coalesce(length(NEW.evidence->>'reference'),0) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'native dispute reviewed invoice/evidence mismatch' USING ERRCODE='23514'; END IF;
    target:=NEW.id;
    IF TG_TABLE_NAME='finance_native_disputes' THEN
      expected:='dispute.record';
      IF NEW.currency<>invoice.currency THEN RAISE EXCEPTION 'native dispute currency mismatch' USING ERRCODE='23514'; END IF;
    ELSE
      expected:='dispute.resolve';
      SELECT * INTO STRICT d FROM finance_native_disputes WHERE ledger_id=NEW.ledger_id AND id=NEW.dispute_id;
      IF d.invoice_id<>NEW.invoice_id OR d.invoice_evidence_hash<>NEW.invoice_evidence_hash
        OR NEW.effective_date<d.effective_date OR NOT EXISTS (SELECT 1 FROM finance_native_events
          WHERE ledger_id=d.ledger_id AND operation_id=d.operation_id AND kind='dispute.record' AND entity_id=d.id) THEN
        RAISE EXCEPTION 'native dispute resolution lost original evidence' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  IF op.action<>expected OR op.result_id<>target OR op.writer_transaction_id<>pg_current_xact_id()::text
    OR EXISTS (SELECT 1 FROM finance_native_events WHERE ledger_id=op.ledger_id AND operation_id=op.id) THEN
    RAISE EXCEPTION 'native dispute requires its open matching operation' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
DO $$ DECLARE name TEXT; BEGIN FOREACH name IN ARRAY ARRAY['protocol','components','resolutions'] LOOP
  EXECUTE format('CREATE TRIGGER finance_native_dispute_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_dispute_%I FOR EACH ROW EXECUTE FUNCTION finance_native_dispute_guard()',name);
END LOOP; END $$;
CREATE TRIGGER finance_native_dispute_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_disputes
  FOR EACH ROW EXECUTE FUNCTION finance_native_dispute_guard();

-- Parent calls this from the shared finance_native_event_guard action dispatcher.
CREATE FUNCTION finance_native_dispute_effective_date(ledger UUID, operation UUID) RETURNS DATE LANGUAGE sql STABLE AS $$
  SELECT effective_date FROM finance_native_disputes WHERE ledger_id=ledger AND operation_id=operation
  UNION ALL SELECT effective_date FROM finance_native_dispute_resolutions WHERE ledger_id=ledger AND operation_id=operation
$$;
CREATE FUNCTION finance_native_dispute_event_check() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE date DATE; BEGIN
  IF NEW.kind IN ('dispute.record','dispute.resolve') THEN
    date:=finance_native_dispute_effective_date(NEW.ledger_id,NEW.operation_id);
    IF date IS NULL OR NEW.effective_at IS DISTINCT FROM date::timestamp
      OR date>NEW.known_at::date THEN
      RAISE EXCEPTION 'native dispute event lost recorded effective date' USING ERRCODE='23514'; END IF;
  END IF; RETURN NULL;
END $$;
CREATE TRIGGER finance_native_dispute_event_check AFTER INSERT ON finance_native_events
  FOR EACH ROW EXECUTE FUNCTION finance_native_dispute_event_check();

-- Signed component changes retain both known order and effective dates. Resolutions never delete a record.
CREATE FUNCTION finance_native_dispute_component_changes(ledger UUID, invoice UUID)
RETURNS TABLE(sequence BIGINT,effective_date DATE,line_id TEXT,kind TEXT,component_id TEXT,amount NUMERIC)
LANGUAGE sql STABLE AS $$
  SELECT e.sequence,d.effective_date,c.line_id,c.kind,c.component_id,c.amount
  FROM finance_native_disputes d JOIN finance_native_dispute_components c ON c.ledger_id=d.ledger_id AND c.dispute_id=d.id
  JOIN finance_native_events e ON e.ledger_id=d.ledger_id AND e.operation_id=d.operation_id
  WHERE d.ledger_id=ledger AND d.invoice_id=invoice
  UNION ALL
  SELECT e.sequence,r.effective_date,c.line_id,c.kind,c.component_id,-c.amount
  FROM finance_native_dispute_resolutions r JOIN finance_native_dispute_components c
    ON c.ledger_id=r.ledger_id AND c.dispute_id=r.dispute_id
  JOIN finance_native_events e ON e.ledger_id=r.ledger_id AND e.operation_id=r.operation_id
  WHERE r.ledger_id=ledger AND r.invoice_id=invoice
$$;
CREATE FUNCTION finance_native_validate_disputes(ledger UUID, invoice UUID) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE event_count BIGINT; BEGIN
  SELECT (SELECT count(*) FROM finance_native_disputes WHERE ledger_id=ledger AND invoice_id=invoice)
    +(SELECT count(*) FROM finance_native_dispute_resolutions WHERE ledger_id=ledger AND invoice_id=invoice)
    +(SELECT count(*) FROM finance_native_allocations WHERE ledger_id=ledger AND invoice_id=invoice)
    +(SELECT count(*) FROM finance_native_allocation_reversals r JOIN finance_native_allocations a
      ON a.ledger_id=r.ledger_id AND a.id=r.allocation_id WHERE a.ledger_id=ledger AND a.invoice_id=invoice)
    INTO event_count;
  IF event_count>512 OR (SELECT count(*) FROM finance_native_dispute_component_changes(ledger,invoice))>10000 THEN
    RAISE EXCEPTION 'native dispute history limit exceeded' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM finance_native_disputes d WHERE d.ledger_id=ledger AND d.invoice_id=invoice
    AND (SELECT count(*) FROM finance_native_dispute_components c WHERE c.ledger_id=d.ledger_id AND c.dispute_id=d.id)
      NOT BETWEEN 1 AND 1000) THEN
    RAISE EXCEPTION 'native dispute components required' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH changes AS (SELECT * FROM finance_native_dispute_component_changes(ledger,invoice)),
    prefixes AS (SELECT DISTINCT sequence FROM changes), balances AS (
      SELECT x.line_id,x.kind,x.component_id,sum(x.amount) OVER (PARTITION BY p.sequence,x.line_id,x.kind,x.component_id
        ORDER BY x.effective_date,x.sequence ROWS UNBOUNDED PRECEDING) AS amount
      FROM prefixes p JOIN changes x ON x.sequence<=p.sequence)
    SELECT 1 FROM balances b JOIN finance_native_document_components c
      ON c.document_id=invoice AND c.line_id=b.line_id AND c.kind=b.kind AND c.component_id=b.component_id
    WHERE b.amount<0 OR b.amount>c.amount) THEN
    RAISE EXCEPTION 'native dispute historical component capacity exceeded' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH changes AS (
    SELECT sequence,effective_date,sum(amount) AS disputed,0::numeric AS allocated,0::numeric AS ds,0::numeric AS us
      FROM finance_native_dispute_component_changes(ledger,invoice) GROUP BY sequence,effective_date
    UNION ALL SELECT e.sequence,a.effective_date,0,a.amount,coalesce(a.disputed_amount,0),
      CASE WHEN a.disputed_amount IS NULL THEN 0 ELSE a.amount-a.disputed_amount END
      FROM finance_native_allocations a JOIN finance_native_events e ON e.ledger_id=a.ledger_id AND e.operation_id=a.operation_id
      WHERE a.ledger_id=ledger AND a.invoice_id=invoice
    UNION ALL SELECT e.sequence,r.effective_date,0,-a.amount,-coalesce(a.disputed_amount,0),
      CASE WHEN a.disputed_amount IS NULL THEN 0 ELSE -(a.amount-a.disputed_amount) END
      FROM finance_native_allocation_reversals r JOIN finance_native_allocations a ON a.ledger_id=r.ledger_id AND a.id=r.allocation_id
      JOIN finance_native_events e ON e.ledger_id=r.ledger_id AND e.operation_id=r.operation_id
      WHERE a.ledger_id=ledger AND a.invoice_id=invoice),
    prefixes AS (SELECT DISTINCT sequence FROM changes), balances AS (
      SELECT sum(x.disputed) OVER w AS disputed,sum(x.allocated) OVER w AS allocated,
        sum(x.ds) OVER w AS ds,sum(x.us) OVER w AS us FROM prefixes p JOIN changes x ON x.sequence<=p.sequence
      WINDOW w AS (PARTITION BY p.sequence ORDER BY x.effective_date,x.sequence ROWS UNBOUNDED PRECEDING))
    SELECT 1 FROM balances b JOIN finance_native_documents d ON d.ledger_id=ledger AND d.id=invoice
    WHERE b.disputed<0 OR b.disputed>d.gross_amount OR b.allocated<0 OR b.allocated>d.gross_amount
      OR b.ds<0 OR b.us<0 OR b.ds>b.disputed OR b.us>d.gross_amount-b.disputed) THEN
    RAISE EXCEPTION 'native dispute historical allocation partition conflict' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION finance_native_dispute_receipt_complete() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE invoice UUID; BEGIN
  IF NEW.action='dispute.record' THEN
    SELECT invoice_id INTO STRICT invoice FROM finance_native_disputes
      WHERE ledger_id=NEW.ledger_id AND operation_id=NEW.id AND id=NEW.result_id;
  ELSIF NEW.action='dispute.resolve' THEN
    SELECT invoice_id INTO STRICT invoice FROM finance_native_dispute_resolutions
      WHERE ledger_id=NEW.ledger_id AND operation_id=NEW.id AND id=NEW.result_id;
  ELSIF NEW.action='allocation.create' THEN
    SELECT invoice_id INTO STRICT invoice FROM finance_native_allocations WHERE ledger_id=NEW.ledger_id AND operation_id=NEW.id;
  ELSIF NEW.action='allocation.reverse' THEN
    SELECT a.invoice_id INTO STRICT invoice FROM finance_native_allocation_reversals r JOIN finance_native_allocations a
      ON a.ledger_id=r.ledger_id AND a.id=r.allocation_id WHERE r.ledger_id=NEW.ledger_id AND r.operation_id=NEW.id;
  ELSE RETURN NULL; END IF;
  PERFORM finance_native_validate_disputes(NEW.ledger_id,invoice); RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_native_dispute_receipt_complete AFTER INSERT ON finance_native_operations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_dispute_receipt_complete();
