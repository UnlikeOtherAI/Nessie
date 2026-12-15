-- UNAPPLIED / UNACCEPTED candidate. Apply only after the native-ledger and native-policy candidates
-- on the parent's exclusive Maxis database. No canonical migration is created by this file.
-- writer_transaction_id belongs to the parent's corrected native-ledger candidate, not this file.
ALTER TABLE finance_native_issuer_versions ADD COLUMN commercial_profile JSONB;
ALTER TABLE finance_native_issuer_versions ADD CONSTRAINT finance_native_commercial_profile_shape CHECK (
  commercial_profile IS NULL OR (jsonb_typeof(commercial_profile) = 'object' AND
    commercial_profile - ARRAY['legalForm','issuerEstablishedCountryCode','territory','regime','vatStatus',
      'vatStatusValidFrom','vatStatusValidThrough','issuerContact','czechRegisterEntry','accountingResponsibilityReference','ukTaxPointBasis'] = '{}'::jsonb));

CREATE TABLE finance_native_document_evidence (
  ledger_id UUID NOT NULL,
  document_id UUID NOT NULL,
  operation_id UUID NOT NULL,
  rules JSONB NOT NULL,
  evidence_hash TEXT NOT NULL,
  minimum_retain_through DATE NOT NULL,
  legal_hold BOOLEAN NOT NULL,
  preparation JSONB NOT NULL,
  CONSTRAINT finance_native_document_evidence_pkey PRIMARY KEY (ledger_id,document_id),
  CONSTRAINT finance_native_document_evidence_ledger_id_document_id_fkey FOREIGN KEY (ledger_id,document_id)
    REFERENCES finance_native_documents(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT finance_native_document_evidence_ledger_id_operation_id_fkey FOREIGN KEY (ledger_id,operation_id)
    REFERENCES finance_native_operations(ledger_id,id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT finance_native_document_evidence_shape CHECK (
    evidence_hash ~ '^[a-f0-9]{64}$' AND jsonb_typeof(rules) = 'object'
    AND rules - ARRAY['kind','input','result'] = '{}'::jsonb
    AND preparation = '{"kind":"accepted_commercial_content","customerAvailability":"not_evidenced"}'::jsonb)
);
CREATE UNIQUE INDEX finance_native_document_evidence_ledger_id_operation_id_key
  ON finance_native_document_evidence(ledger_id,operation_id);

-- These checks bind stored evidence to actual accepted rows. SQL never substitutes for source/authority
-- admission, supported country evaluation or a deployed correction path. Rule hashes retain their own version.
CREATE FUNCTION finance_native_core_evidence_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  d finance_native_documents;
  original finance_native_documents;
  prior finance_native_document_evidence;
  op finance_native_operations;
  scope finance_native_ledgers;
  config finance_native_issuer_versions;
  input JSONB; result JSONB; issue JSONB; policy JSONB; context JSONB;
  retain DATE; held BOOLEAN; profile_key TEXT;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable native legal evidence'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  SELECT * INTO STRICT d FROM finance_native_documents WHERE ledger_id=NEW.ledger_id AND id=NEW.document_id;
  SELECT * INTO STRICT op FROM finance_native_operations WHERE ledger_id=NEW.ledger_id AND id=NEW.operation_id;
  SELECT * INTO STRICT scope FROM finance_native_ledgers WHERE id=NEW.ledger_id;
  SELECT * INTO STRICT config FROM finance_native_issuer_versions
    WHERE ledger_id=d.ledger_id AND issuer_id=d.issuer_id AND version=d.issuer_version;
  input := NEW.rules->'input'; result := NEW.rules->'result'; context := input->'context';
  IF NEW.operation_id <> d.operation_id OR NEW.evidence_hash <> d.evidence_hash
    OR op.result_id <> d.id OR op.action <> (d.kind || '.issue')
    OR NEW.rules->>'kind' IS DISTINCT FROM d.kind
    OR result->>'status' IS DISTINCT FROM 'accepted'
    OR input->>'contractVersion' IS DISTINCT FROM '1'
    OR context->>'operationId' IS DISTINCT FROM op.id::text
    OR context->>'organizationId' IS DISTINCT FROM scope.organization_id::text
    OR context->>'teamId' IS DISTINCT FROM scope.team_id::text
    OR EXISTS (SELECT 1 FROM finance_native_events WHERE ledger_id=NEW.ledger_id AND operation_id=NEW.operation_id)
    OR jsonb_typeof(context->'actor') IS DISTINCT FROM 'object'
    OR context->'actor'->>'type' IS DISTINCT FROM (CASE WHEN op.agent_id IS NULL THEN 'user' ELSE 'agent' END)
    OR (context->'actor'->>'id') IS NULL
    OR (context->'actor'->>'id') !~ '^[0-9a-fA-F-]{36}$'
    OR (op.agent_id IS NOT NULL AND context->'actor'->>'id' IS DISTINCT FROM op.agent_id::text) THEN
    RAISE EXCEPTION 'native legal evidence context/effect mismatch' USING ERRCODE='23514';
  END IF;
  IF d.kind = 'invoice' THEN
    issue := input;
    IF input->'issuer' IS DISTINCT FROM config.configuration
      OR input->'draft' IS DISTINCT FROM d.content OR input->'calculation' IS DISTINCT FROM d.calculation
      OR result->'evidence'->'context' IS DISTINCT FROM context THEN
      RAISE EXCEPTION 'native original input mismatch' USING ERRCODE='23514'; END IF;
    IF config.commercial_profile IS NULL THEN
      RAISE EXCEPTION 'dated issuer commercial profile is incomplete' USING ERRCODE='23514'; END IF;
    FOREACH profile_key IN ARRAY ARRAY['legalForm','issuerEstablishedCountryCode','territory','regime','vatStatus',
      'vatStatusValidFrom','vatStatusValidThrough','issuerContact','czechRegisterEntry','accountingResponsibilityReference',
      'ukTaxPointBasis'] LOOP
      IF NOT config.commercial_profile ? profile_key
        OR config.commercial_profile->profile_key IS DISTINCT FROM input->'facts'->profile_key THEN
        RAISE EXCEPTION 'issuer commercial facts differ from accepted version' USING ERRCODE='23514'; END IF;
    END LOOP;
    retain := (result->'evidence'->>'minimumRetainThrough')::date;
    held := (result->'evidence'->>'legalHold')::boolean;
  ELSE
    SELECT * INTO STRICT original FROM finance_native_documents WHERE ledger_id=d.ledger_id AND id=d.original_invoice_id;
    SELECT * INTO STRICT prior FROM finance_native_document_evidence WHERE ledger_id=d.ledger_id AND document_id=original.id;
    issue := input->'original';
    IF prior.rules->>'kind' IS DISTINCT FROM 'invoice' OR issue IS DISTINCT FROM prior.rules->'input'
      OR input->'originalDocument'->>'id' IS DISTINCT FROM original.id::text
      OR input->'originalDocument'->>'revision' IS DISTINCT FROM '1'
      OR input->'originalDocument'->>'number' IS DISTINCT FROM original.number
      OR input->'originalDocument'->>'issueDate' IS DISTINCT FROM original.issue_date::text
      OR result->'originalDocument' IS DISTINCT FROM input->'originalDocument'
      OR result->'context' IS DISTINCT FROM context
      OR result->'lines' IS DISTINCT FROM d.calculation->'lines'
      OR (result->>'netAmount')::numeric IS DISTINCT FROM d.net_amount
      OR (result->>'taxAmount')::numeric IS DISTINCT FROM d.tax_amount
      OR (result->>'grossAmount')::numeric IS DISTINCT FROM d.gross_amount
      OR input->>'issueDate' IS DISTINCT FROM d.issue_date::text
      OR input->>'reason' IS DISTINCT FROM d.reason THEN
      RAISE EXCEPTION 'native correction lost original evidence' USING ERRCODE='23514'; END IF;
    -- Preparation cannot prove the separate Czech recipient-effort recognition event.
    IF result->>'recognition' = 'requires_recipient_availability_efforts'
      AND result->>'taxRecognitionPeriodPending' IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'recipient effort evidence is not recorded by preparation' USING ERRCODE='23514'; END IF;
    retain := greatest(prior.minimum_retain_through,(result->>'minimumRetainThrough')::date);
    held := prior.legal_hold OR (result->>'legalHold')::boolean;
  END IF;
  policy := result->'evidence'->'ruleset';
  IF result->'evidence'->'issuerReference' IS DISTINCT FROM issue->'issuer'->'reference'
    OR result->'evidence'->'calculation' IS DISTINCT FROM issue->'calculation'
    OR result->'evidence'->'context' IS DISTINCT FROM issue->'context'
    OR result->'evidence'->>'issueReadiness' IS DISTINCT FROM 'unavailable'
    OR result->'evidence'->>'effectAdmission' IS DISTINCT FROM 'requires_current_service_admission'
    OR coalesce(length(issue->'facts'->>'issuerContact'),0) NOT BETWEEN 1 AND 500
    OR (issue->'issuer'->>'issuingCountryCode' = 'CZ' AND
      coalesce(length(issue->'facts'->>'czechRegisterEntry'),0) NOT BETWEEN 1 AND 500)
    OR input->'numbering'->>'seriesId' IS DISTINCT FROM d.series_id::text
    OR input->'numbering'->>'issuerId' IS DISTINCT FROM d.issuer_id::text
    OR input->'numbering'->'policy' IS DISTINCT FROM d.policies->'numbering'
    OR d.policies IS DISTINCT FROM jsonb_build_object('ruleset',policy->'reference','tax',policy->'taxPolicy',
      'rounding',policy->'roundingPolicy','numbering',policy->'numberingPolicy',
      'correction',policy->'correctionPolicy','retention',policy->'retentionPolicy')
    OR retain IS NULL OR held IS NULL
    OR NEW.minimum_retain_through IS DISTINCT FROM retain OR NEW.legal_hold IS DISTINCT FROM held THEN
    RAISE EXCEPTION 'native legal policy/retention evidence mismatch' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_native_core_evidence_guard BEFORE INSERT OR UPDATE OR DELETE
  ON finance_native_document_evidence FOR EACH ROW EXECUTE FUNCTION finance_native_core_evidence_guard();

CREATE FUNCTION finance_native_core_evidence_required() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM finance_native_document_evidence e
    WHERE e.ledger_id=NEW.ledger_id AND e.document_id=NEW.id AND e.operation_id=NEW.operation_id) THEN
    RAISE EXCEPTION 'native document requires full legal input and retention evidence' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_native_core_evidence_required AFTER INSERT ON finance_native_documents
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_core_evidence_required();
