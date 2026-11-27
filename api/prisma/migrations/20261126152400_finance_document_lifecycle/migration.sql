BEGIN;

-- Prepared documents own their number, content and source evidence. Only finalization creates principal.
ALTER TABLE finance_native_operations DROP CONSTRAINT finance_native_operations_check;
ALTER TABLE finance_native_operations ADD CONSTRAINT finance_native_operations_check CHECK (
  contract_version = 1 AND input_hash ~ '^[a-f0-9]{64}$' AND length(human_subject) BETWEEN 1 AND 500
  AND action IN ('issuer.configure','series.create','invoice.prepare','credit.prepare','invoice.issue','credit.issue',
    'invoice.availability.record','credit.availability.record','invoice.responsibility.record','credit.responsibility.record',
    'invoice.retention.extend','credit.retention.extend','settlement.record','allocation.create','allocation.reverse',
    'refund.record','association.remap','dispute.record','dispute.resolve'));

CREATE VIEW finance_native_final_documents AS
  SELECT d.* FROM finance_native_documents d
  JOIN finance_native_legal_finalizations f ON f.ledger_id=d.ledger_id AND f.document_id=d.id
    AND f.preparation_operation_id=d.operation_id;


CREATE OR REPLACE FUNCTION finance_native_policy_lock_key(org_id UUID, resource TEXT, verb TEXT)
RETURNS BIGINT LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN resource IN ('finance_draft','finance_issuer','finance_invoice','finance_credit',
    'finance_settlement','finance_forecast')
    THEN hashtextextended('finance-native-policy:' || org_id::text || ':' || resource || ':' || verb, 0)
    ELSE NULL END
$$;

CREATE OR REPLACE FUNCTION finance_native_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE op UUID; parent finance_native_documents; receipt finance_native_operations; expected TEXT; result UUID; scope finance_native_ledgers; BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable native evidence'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  IF TG_TABLE_NAME = 'finance_native_issuers' THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'finance_native_operations' THEN
    IF NEW.writer_transaction_id IS DISTINCT FROM pg_current_xact_id()::text THEN
      RAISE EXCEPTION 'native transaction identity must be server-derived' USING ERRCODE = '23514'; END IF;
    IF EXISTS (SELECT 1 FROM finance_native_operations WHERE ledger_id = NEW.ledger_id
      AND writer_transaction_id = NEW.writer_transaction_id) THEN
      RAISE EXCEPTION 'one native action per ledger transaction' USING ERRCODE = '23514'; END IF; RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'finance_native_document_components' THEN
    SELECT * INTO STRICT parent FROM finance_native_documents WHERE id = NEW.document_id AND ledger_id = NEW.ledger_id;
    op := parent.operation_id;
  ELSE op := NEW.operation_id; END IF;
  SELECT * INTO STRICT receipt FROM finance_native_operations WHERE id = op AND ledger_id = NEW.ledger_id;
  expected := CASE TG_TABLE_NAME WHEN 'finance_native_issuer_versions' THEN 'issuer.configure'
    WHEN 'finance_native_settlements' THEN 'settlement.record' WHEN 'finance_native_allocations' THEN 'allocation.create'
    WHEN 'finance_native_allocation_reversals' THEN 'allocation.reverse' WHEN 'finance_native_refunds' THEN 'refund.record'
    WHEN 'finance_native_associations' THEN 'association.remap' ELSE receipt.action END;
  IF TG_TABLE_NAME = 'finance_native_issuer_versions' THEN result := NEW.issuer_id;
    SELECT * INTO STRICT scope FROM finance_native_ledgers WHERE id = NEW.ledger_id;
    IF NEW.version <> coalesce((SELECT max(version) FROM finance_native_issuer_versions WHERE issuer_id = NEW.issuer_id),0) + 1
      OR NEW.configuration->'reference' IS DISTINCT FROM jsonb_build_object('organizationId',scope.organization_id,
      'teamId',scope.team_id,'issuerId',NEW.issuer_id,'configurationVersion',NEW.version)
      OR NEW.configuration->>'schemaVersion' IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'issuer version/scope mismatch' USING ERRCODE = '23514'; END IF;
  ELSIF TG_TABLE_NAME = 'finance_native_document_components' THEN result := parent.id;
  ELSE result := NEW.id; END IF;
  IF TG_TABLE_NAME = 'finance_native_associations' THEN IF NEW.revision = 1 THEN
    SELECT * INTO STRICT parent FROM finance_native_documents WHERE id = NEW.document_id;
    expected := parent.kind || '.prepare'; result := parent.id;
    IF NEW.client IS DISTINCT FROM parent.economic_debtor OR op <> parent.operation_id THEN
      RAISE EXCEPTION 'initial association must retain economic debtor' USING ERRCODE = '23514'; END IF;
  END IF; END IF;
  IF receipt.action <> expected OR receipt.result_id <> result OR EXISTS
    (SELECT 1 FROM finance_native_events WHERE operation_id = op) THEN
    RAISE EXCEPTION 'effect does not match open operation' USING ERRCODE = '23514'; END IF;
  IF TG_TABLE_NAME = 'finance_native_associations' THEN
    IF (NEW.revision > 1 AND NOT EXISTS (SELECT 1 FROM finance_native_final_documents
      WHERE ledger_id=NEW.ledger_id AND id=NEW.document_id))
      OR NOT finance_native_reference(NEW.ledger_id, NEW.binding_id, NEW.client)
      OR NEW.revision <> coalesce((SELECT max(revision) FROM finance_native_associations WHERE document_id = NEW.document_id),0) + 1 THEN
      RAISE EXCEPTION 'association scope/revision mismatch' USING ERRCODE = '23514'; END IF;
  ELSIF TG_TABLE_NAME = 'finance_native_settlements' THEN
    IF NOT finance_native_reference(NEW.ledger_id, NEW.debtor_binding_id, NEW.economic_debtor) THEN
      RAISE EXCEPTION 'settlement debtor scope mismatch' USING ERRCODE = '23514'; END IF;
  END IF; RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION finance_native_document_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE series finance_native_series; scope finance_native_ledgers; BEGIN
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
  NEW.series_number := series.next_number; NEW.number := series.prefix || series.next_number::text;
  UPDATE finance_native_series SET next_number = next_number + 1 WHERE id = series.id;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION finance_native_core_evidence_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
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
    OR op.result_id <> d.id OR op.action <> (d.kind || '.prepare')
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
      OR input->>'reason' IS DISTINCT FROM d.reason
      OR d.economic_debtor IS DISTINCT FROM issue->'draft'->'billTo'->'reference'
      OR d.issuer_id::text IS DISTINCT FROM issue->'issuer'->'reference'->>'issuerId'
      OR d.calculation IS DISTINCT FROM (issue->'calculation' || jsonb_build_object(
        'lines',result->'lines','netAmount',result->'netAmount',
        'taxAmount',result->'taxAmount','grossAmount',result->'grossAmount'))
      OR jsonb_array_length(d.content->'lines') IS DISTINCT FROM jsonb_array_length(result->'lineParticulars')
      OR jsonb_array_length(result->'lines') IS DISTINCT FROM jsonb_array_length(result->'lineParticulars')
      OR EXISTS (SELECT line->>'lineId' FROM jsonb_array_elements(d.content->'lines') line
        GROUP BY line->>'lineId' HAVING count(*) <> 1)
      OR EXISTS (SELECT line->>'lineId' FROM jsonb_array_elements(result->'lines') line
        GROUP BY line->>'lineId' HAVING count(*) <> 1)
      OR EXISTS (SELECT line->>'lineId' FROM jsonb_array_elements(result->'lineParticulars') line
        GROUP BY line->>'lineId' HAVING count(*) <> 1)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(result->'lines') line
        WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d.content->'lines') stored
          WHERE stored->>'lineId'=line->>'lineId'))
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(d.content->'lines') line
        LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(issue->'draft'->'lines')
          WHERE value->>'lineId'=line->>'lineId') orig ON true
        LEFT JOIN LATERAL (SELECT value FROM jsonb_array_elements(result->'lineParticulars')
          WHERE value->>'lineId'=line->>'lineId') accepted ON true
        WHERE orig.value IS NULL OR accepted.value IS NULL
          OR (SELECT count(*) FROM jsonb_array_elements(issue->'draft'->'lines') original_line
            WHERE original_line->>'lineId'=line->>'lineId') <> 1
          OR line->'description'->>'value' IS DISTINCT FROM accepted.value->>'description'
          OR accepted.value->>'description' IS DISTINCT FROM orig.value->'description'->>'value'
          OR (line->'quantity'->>'value')::numeric IS DISTINCT FROM (accepted.value->>'quantity')::numeric
          OR (accepted.value->>'quantity')::numeric IS DISTINCT FROM (orig.value->'quantity'->>'value')::numeric
          OR line->'tax'->'value' IS DISTINCT FROM orig.value->'tax'->'value') THEN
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

CREATE OR REPLACE FUNCTION finance_native_validate_document(document UUID) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE d finance_native_documents; original finance_native_documents; config JSONB; BEGIN
  SELECT * INTO STRICT d FROM finance_native_documents WHERE id = document;
  SELECT configuration INTO STRICT config FROM finance_native_issuer_versions
    WHERE ledger_id = d.ledger_id AND issuer_id = d.issuer_id AND version = d.issuer_version;
  IF NOT finance_native_reference(d.ledger_id,d.debtor_binding_id,d.economic_debtor)
    OR d.content->'billTo'->'reference' IS DISTINCT FROM d.economic_debtor
    OR d.content->'currency'->>'value' IS DISTINCT FROM d.currency
    OR d.content->'issueDate'->>'value' IS DISTINCT FROM d.issue_date::text
    OR (d.content->'dueDate'->>'value')::date IS DISTINCT FROM d.due_date
    OR d.calculation->>'currency' IS DISTINCT FROM d.currency
    OR d.calculation->>'policyVersion' IS DISTINCT FROM 'finance-line-half-up-v1'
    OR d.calculation->>'currencyCatalogueVersion' IS DISTINCT FROM 'finance-currencies-v1'
    OR (d.calculation->>'precision')::integer IS DISTINCT FROM finance_native_precision(d.currency)
    OR (d.calculation->>'netAmount')::numeric IS DISTINCT FROM d.net_amount
    OR (d.calculation->>'taxAmount')::numeric IS DISTINCT FROM d.tax_amount
    OR (d.calculation->>'grossAmount')::numeric IS DISTINCT FROM d.gross_amount
    OR d.policies->'ruleset' IS DISTINCT FROM config->'ruleset'
    OR d.policies->'retention' IS DISTINCT FROM config->'retentionPolicy'
    OR NOT EXISTS (SELECT 1 FROM finance_native_associations WHERE document_id=d.id AND revision=1)
    OR NOT EXISTS (SELECT 1 FROM finance_native_document_components WHERE document_id=d.id AND kind='net')
    OR (SELECT jsonb_agg(line->>'lineId' ORDER BY line->>'lineId') FROM jsonb_array_elements(d.content->'lines') line)
      IS DISTINCT FROM (SELECT jsonb_agg(line->>'lineId' ORDER BY line->>'lineId') FROM jsonb_array_elements(d.calculation->'lines') line) THEN
    RAISE EXCEPTION 'accepted document evidence mismatch' USING ERRCODE = '23514'; END IF;
  IF d.kind = 'invoice' THEN
    IF NOT EXISTS (SELECT 1 FROM finance_draft_events e JOIN finance_drafts f ON f.id=e.draft_id
      JOIN finance_native_ledgers l ON l.id=d.ledger_id WHERE e.draft_id=d.source_draft_id
      AND e.revision=d.source_draft_revision AND e.organization_id=l.organization_id AND e.team_id=l.team_id
      AND e.content->'content'=d.content AND f.revision=e.revision AND f.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'issue requires current accepted draft revision' USING ERRCODE='23514'; END IF;
  ELSE
    SELECT * INTO STRICT original FROM finance_native_final_documents WHERE id=d.original_invoice_id AND ledger_id=d.ledger_id;
    IF original.kind <> 'invoice' OR original.issuer_id <> d.issuer_id OR original.currency <> d.currency
      OR original.economic_debtor <> d.economic_debtor OR d.issue_date < original.issue_date THEN
      RAISE EXCEPTION 'incompatible credit correction' USING ERRCODE='23514'; END IF;
  END IF;
  IF EXISTS (WITH expected AS (
    SELECT line->>'lineId' line_id, 'net' kind, '' component_id, (line->>'netAmount')::numeric amount
      FROM jsonb_array_elements(d.calculation->'lines') line UNION ALL
    SELECT line->>'lineId','tax',tax->>'componentId',(tax->>'amount')::numeric
      FROM jsonb_array_elements(d.calculation->'lines') line CROSS JOIN LATERAL jsonb_array_elements(line->'taxComponents') tax),
    actual AS (SELECT line_id,kind,component_id,amount FROM finance_native_document_components WHERE document_id=d.id)
    SELECT 1 FROM ((SELECT * FROM expected EXCEPT SELECT * FROM actual) UNION ALL
      (SELECT * FROM actual EXCEPT SELECT * FROM expected) UNION ALL
      SELECT line_id,kind,component_id,min(amount) FROM expected GROUP BY 1,2,3 HAVING count(*)<>1) mismatch) THEN
    RAISE EXCEPTION 'accepted component evidence mismatch' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(d.calculation->'lines') line WHERE
    (line->>'grossAmount')::numeric <> (line->>'netAmount')::numeric + coalesce((SELECT sum((t->>'amount')::numeric)
    FROM jsonb_array_elements(line->'taxComponents') t),0)) OR EXISTS
    (SELECT 1 FROM finance_native_document_components WHERE document_id=d.id
    AND amount <> round(amount,finance_native_precision(d.currency))) OR
    (SELECT coalesce(sum(amount) FILTER (WHERE kind='net'),0) FROM finance_native_document_components WHERE document_id=d.id) <> d.net_amount OR
    (SELECT coalesce(sum(amount) FILTER (WHERE kind='tax'),0) FROM finance_native_document_components WHERE document_id=d.id) <> d.tax_amount THEN
    RAISE EXCEPTION 'document total conservation failed' USING ERRCODE='23514'; END IF;
END $$;

CREATE OR REPLACE FUNCTION finance_native_dispute_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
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
    SELECT * INTO STRICT invoice FROM finance_native_final_documents WHERE ledger_id=NEW.ledger_id AND id=NEW.invoice_id;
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

CREATE OR REPLACE FUNCTION finance_native_event_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE op finance_native_operations; date DATE; opening TIMESTAMP; BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable native event'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  SELECT * INTO STRICT op FROM finance_native_operations WHERE id = NEW.operation_id AND ledger_id = NEW.ledger_id;
  IF NEW.kind <> op.action OR NEW.entity_id <> op.result_id THEN RAISE EXCEPTION 'receipt event mismatch' USING ERRCODE = '23514'; END IF;
  IF op.action IN ('invoice.prepare','credit.prepare') THEN SELECT issue_date INTO date FROM finance_native_documents WHERE id = op.result_id;
  ELSIF op.action IN ('dispute.record','dispute.resolve') THEN
    date := finance_native_dispute_effective_date(NEW.ledger_id,op.id);
    SELECT f.issue_occurred_at INTO STRICT opening FROM finance_native_legal_finalizations f
      JOIN (SELECT invoice_id FROM finance_native_disputes WHERE operation_id=op.id UNION ALL
        SELECT invoice_id FROM finance_native_dispute_resolutions WHERE operation_id=op.id) d ON f.document_id=d.invoice_id;
  ELSIF op.action = 'settlement.record' THEN SELECT received_date INTO date FROM finance_native_settlements WHERE id = op.result_id;
  ELSIF op.action = 'allocation.create' THEN SELECT effective_date INTO date FROM finance_native_allocations WHERE id = op.result_id;
    SELECT greatest(i.issue_occurred_at,c.issue_occurred_at) INTO STRICT opening FROM finance_native_allocations a
      JOIN finance_native_legal_finalizations i ON i.document_id=a.invoice_id
      LEFT JOIN finance_native_legal_finalizations c ON c.document_id=a.credit_id WHERE a.id=op.result_id;
  ELSIF op.action = 'allocation.reverse' THEN SELECT effective_date INTO date FROM finance_native_allocation_reversals WHERE id = op.result_id;
    SELECT e.effective_at INTO STRICT opening FROM finance_native_allocation_reversals r
      JOIN finance_native_allocations a ON a.id=r.allocation_id JOIN finance_native_events e ON e.operation_id=a.operation_id
      WHERE r.id=op.result_id;
  ELSIF op.action = 'refund.record' THEN SELECT refunded_date INTO date FROM finance_native_refunds WHERE id = op.result_id;
    SELECT f.issue_occurred_at INTO opening FROM finance_native_refunds r
      JOIN finance_native_legal_finalizations f ON f.document_id=r.credit_id WHERE r.id=op.result_id;
  END IF;
  IF date < opening::date THEN RAISE EXCEPTION 'financial event precedes original' USING ERRCODE='23514'; END IF;
  NEW.known_at := greatest(clock_timestamp() AT TIME ZONE 'UTC', (SELECT known_at FROM finance_native_events
    WHERE ledger_id=NEW.ledger_id ORDER BY sequence DESC LIMIT 1));
  NEW.effective_at := greatest(coalesce(date::timestamp, NEW.known_at),opening);
  UPDATE finance_native_ledgers SET last_sequence = last_sequence + 1 WHERE id = NEW.ledger_id RETURNING last_sequence INTO NEW.sequence;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION finance_native_dispute_event_check() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE date DATE; BEGIN
  IF NEW.kind IN ('dispute.record','dispute.resolve') THEN
    date:=finance_native_dispute_effective_date(NEW.ledger_id,NEW.operation_id);
    IF date IS NULL OR NEW.effective_at::date IS DISTINCT FROM date
      OR date>NEW.known_at::date THEN
      RAISE EXCEPTION 'native dispute event lost recorded effective date' USING ERRCODE='23514'; END IF;
  END IF; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION finance_native_validate_disputes(ledger UUID, invoice UUID) RETURNS VOID LANGUAGE plpgsql AS $$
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
  IF EXISTS (WITH changes AS (SELECT c.*,e.effective_at FROM finance_native_dispute_component_changes(ledger,invoice) c
      JOIN finance_native_events e ON e.ledger_id=ledger AND e.sequence=c.sequence),
    prefixes AS (SELECT DISTINCT sequence FROM changes), balances AS (
      SELECT x.line_id,x.kind,x.component_id,sum(x.amount) OVER (PARTITION BY p.sequence,x.line_id,x.kind,x.component_id
        ORDER BY x.effective_at,x.sequence ROWS UNBOUNDED PRECEDING) AS amount
      FROM prefixes p JOIN changes x ON x.sequence<=p.sequence)
    SELECT 1 FROM balances b JOIN finance_native_document_components c
      ON c.document_id=invoice AND c.line_id=b.line_id AND c.kind=b.kind AND c.component_id=b.component_id
    WHERE b.amount<0 OR b.amount>c.amount) THEN
    RAISE EXCEPTION 'native dispute historical component capacity exceeded' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH changes AS (
    SELECT c.sequence,e.effective_at,sum(c.amount) AS disputed,0::numeric AS allocated,0::numeric AS ds,0::numeric AS us
      FROM finance_native_dispute_component_changes(ledger,invoice) c
      JOIN finance_native_events e ON e.ledger_id=ledger AND e.sequence=c.sequence GROUP BY c.sequence,e.effective_at
    UNION ALL SELECT e.sequence,e.effective_at,0,a.amount,coalesce(a.disputed_amount,0),
      CASE WHEN a.disputed_amount IS NULL THEN 0 ELSE a.amount-a.disputed_amount END
      FROM finance_native_allocations a JOIN finance_native_events e ON e.ledger_id=a.ledger_id AND e.operation_id=a.operation_id
      WHERE a.ledger_id=ledger AND a.invoice_id=invoice
    UNION ALL SELECT e.sequence,e.effective_at,0,-a.amount,-coalesce(a.disputed_amount,0),
      CASE WHEN a.disputed_amount IS NULL THEN 0 ELSE -(a.amount-a.disputed_amount) END
      FROM finance_native_allocation_reversals r JOIN finance_native_allocations a ON a.ledger_id=r.ledger_id AND a.id=r.allocation_id
      JOIN finance_native_events e ON e.ledger_id=r.ledger_id AND e.operation_id=r.operation_id
      WHERE a.ledger_id=ledger AND a.invoice_id=invoice),
    prefixes AS (SELECT DISTINCT sequence FROM changes), balances AS (
      SELECT sum(x.disputed) OVER w AS disputed,sum(x.allocated) OVER w AS allocated,
        sum(x.ds) OVER w AS ds,sum(x.us) OVER w AS us FROM prefixes p JOIN changes x ON x.sequence<=p.sequence
      WINDOW w AS (PARTITION BY p.sequence ORDER BY x.effective_at,x.sequence ROWS UNBOUNDED PRECEDING))
    SELECT 1 FROM balances b JOIN finance_native_final_documents d ON d.ledger_id=ledger AND d.id=invoice
    WHERE b.disputed<0 OR b.disputed>d.gross_amount OR b.allocated<0 OR b.allocated>d.gross_amount
      OR b.ds<0 OR b.us<0 OR b.ds>b.disputed OR b.us>d.gross_amount-b.disputed) THEN
    RAISE EXCEPTION 'native dispute historical allocation partition conflict' USING ERRCODE='23514'; END IF;
END $$;

CREATE OR REPLACE FUNCTION finance_native_validate_capacity(ledger UUID) RETURNS VOID LANGUAGE plpgsql AS $$ BEGIN
  IF EXISTS (SELECT 1 FROM finance_native_final_documents c JOIN finance_native_document_components cc ON cc.document_id=c.id
    LEFT JOIN finance_native_document_components oc ON oc.document_id=c.original_invoice_id AND oc.line_id=cc.line_id
    AND oc.kind=cc.kind AND oc.component_id=cc.component_id WHERE c.ledger_id=ledger AND c.kind='credit' AND oc.document_id IS NULL)
    OR EXISTS (SELECT 1 FROM finance_native_final_documents c JOIN finance_native_document_components cc ON cc.document_id=c.id
    JOIN finance_native_document_components oc ON oc.document_id=c.original_invoice_id AND oc.line_id=cc.line_id
    AND oc.kind=cc.kind AND oc.component_id=cc.component_id WHERE c.ledger_id=ledger AND c.kind='credit'
    GROUP BY c.original_invoice_id,cc.line_id,cc.kind,cc.component_id,oc.amount HAVING sum(cc.amount)>oc.amount) THEN
    RAISE EXCEPTION 'correction component capacity exceeded' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH corrected AS (SELECT c.original_invoice_id invoice_id,cc.line_id,
    sum(cc.amount) FILTER (WHERE cc.kind='net') net FROM finance_native_final_documents c
    JOIN finance_native_document_components cc ON cc.document_id=c.id WHERE c.ledger_id=ledger AND c.kind='credit' GROUP BY 1,2)
    SELECT 1 FROM corrected x JOIN finance_native_final_documents d ON d.id=x.invoice_id
    JOIN finance_native_document_components n ON n.document_id=d.id AND n.line_id=x.line_id AND n.kind='net'
    WHERE x.net IS NULL OR x.net <= 0 OR n.amount <= 0 OR EXISTS (SELECT 1 FROM finance_native_document_components tax
      WHERE tax.document_id=d.id AND tax.line_id=x.line_id AND tax.kind='tax' AND
      coalesce((SELECT sum(cc.amount) FROM finance_native_final_documents c JOIN finance_native_document_components cc ON cc.document_id=c.id
        WHERE c.original_invoice_id=d.id AND cc.line_id=x.line_id AND cc.kind='tax' AND cc.component_id=tax.component_id),0)
        <> round(tax.amount*x.net/nullif(n.amount,0),finance_native_precision(d.currency)))) THEN
    RAISE EXCEPTION 'cumulative credit rounding conservation failed' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH sources AS (SELECT id, 'settlement' kind, issuer_id,economic_debtor,currency,amount,received_date date
    FROM finance_native_settlements WHERE ledger_id=ledger UNION ALL SELECT id,'credit',issuer_id,economic_debtor,currency,
    gross_amount,issue_date FROM finance_native_final_documents WHERE ledger_id=ledger AND kind='credit')
    SELECT 1 FROM finance_native_allocations a LEFT JOIN finance_native_final_documents d ON d.id=a.invoice_id
    LEFT JOIN sources s ON s.id=coalesce(a.settlement_id,a.credit_id) AND s.kind=CASE WHEN a.settlement_id IS NULL THEN 'credit' ELSE 'settlement' END
    WHERE a.ledger_id=ledger AND (s.id IS NULL OR d.id IS NULL OR d.kind<>'invoice' OR d.issuer_id<>s.issuer_id OR d.economic_debtor<>s.economic_debtor
      OR a.currency<>s.currency OR a.currency<>d.currency OR a.effective_date<greatest(d.issue_date,s.date))) THEN
    RAISE EXCEPTION 'incompatible allocation source/destination' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM finance_native_final_documents d JOIN finance_native_allocations a ON a.invoice_id=d.id
    WHERE d.ledger_id=ledger AND NOT EXISTS (SELECT 1 FROM finance_native_allocation_reversals r WHERE r.allocation_id=a.id)
    GROUP BY d.id,d.gross_amount HAVING sum(a.amount)>d.gross_amount) THEN
    RAISE EXCEPTION 'invoice capacity exceeded' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM finance_native_allocation_reversals r JOIN finance_native_allocations a ON a.id=r.allocation_id
    WHERE r.ledger_id=ledger AND r.effective_date<a.effective_date) THEN
    RAISE EXCEPTION 'reversal precedes allocation' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH sources AS (SELECT id,'settlement' kind,currency,amount,received_date date FROM finance_native_settlements WHERE ledger_id=ledger
    UNION ALL SELECT id,'credit',currency,gross_amount,issue_date FROM finance_native_final_documents WHERE ledger_id=ledger AND kind='credit')
    SELECT 1 FROM sources s WHERE coalesce((SELECT sum(a.amount) FROM finance_native_allocations a WHERE a.ledger_id=ledger
      AND CASE WHEN s.kind='credit' THEN a.credit_id=s.id ELSE a.settlement_id=s.id END AND NOT EXISTS
      (SELECT 1 FROM finance_native_allocation_reversals r WHERE r.allocation_id=a.id)),0) + coalesce((SELECT sum(r.amount)
      FROM finance_native_refunds r WHERE r.ledger_id=ledger AND CASE WHEN s.kind='credit' THEN r.credit_id=s.id ELSE r.settlement_id=s.id END),0)>s.amount)
    OR EXISTS (SELECT 1 FROM finance_native_refunds r LEFT JOIN finance_native_final_documents c ON c.id=r.credit_id
    LEFT JOIN finance_native_settlements s ON s.id=r.settlement_id WHERE r.ledger_id=ledger AND
    (r.currency IS DISTINCT FROM coalesce(c.currency,s.currency) OR (r.credit_id IS NOT NULL AND c.kind IS DISTINCT FROM 'credit')
      OR r.refunded_date<coalesce(c.issue_date,s.received_date))) THEN
    RAISE EXCEPTION 'source allocation/refund capacity or currency failed' USING ERRCODE='23514'; END IF;
END $$;

CREATE OR REPLACE FUNCTION finance_native_receipt_complete() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE target TEXT; found BOOLEAN; BEGIN
  IF NOT EXISTS (SELECT 1 FROM finance_native_events e WHERE e.operation_id=NEW.id AND e.ledger_id=NEW.ledger_id
    AND e.kind=NEW.action AND e.entity_id=NEW.result_id) THEN
    RAISE EXCEPTION 'native receipt requires one matching event' USING ERRCODE='23514'; END IF;
  target := CASE NEW.action WHEN 'issuer.configure' THEN 'issuer_versions' WHEN 'series.create' THEN 'series'
    WHEN 'invoice.prepare' THEN 'documents' WHEN 'credit.prepare' THEN 'documents'
    WHEN 'invoice.issue' THEN 'legal_finalizations' WHEN 'credit.issue' THEN 'legal_finalizations'
    WHEN 'dispute.record' THEN 'disputes' WHEN 'dispute.resolve' THEN 'dispute_resolutions'
    WHEN 'invoice.availability.record' THEN 'legal_records' WHEN 'credit.availability.record' THEN 'legal_records'
    WHEN 'invoice.responsibility.record' THEN 'legal_records' WHEN 'credit.responsibility.record' THEN 'legal_records'
    WHEN 'invoice.retention.extend' THEN 'legal_records' WHEN 'credit.retention.extend' THEN 'legal_records' WHEN 'settlement.record' THEN 'settlements'
    WHEN 'allocation.create' THEN 'allocations' WHEN 'allocation.reverse' THEN 'allocation_reversals'
    WHEN 'refund.record' THEN 'refunds' WHEN 'association.remap' THEN 'associations' END;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM finance_native_%I WHERE ledger_id=$1 AND operation_id=$2 AND %I=$3)',
    target, CASE WHEN NEW.action='issuer.configure' THEN 'issuer_id' WHEN target='legal_finalizations' THEN 'document_id' ELSE 'id' END)
    INTO found USING NEW.ledger_id,NEW.id,NEW.result_id;
  IF NOT found THEN RAISE EXCEPTION 'native receipt requires committed effect' USING ERRCODE='23514'; END IF;
  IF NEW.action IN ('invoice.prepare','credit.prepare') THEN PERFORM finance_native_validate_document(NEW.result_id); END IF;
  PERFORM finance_native_validate_capacity(NEW.ledger_id); RETURN NULL;
END $$;

-- Each commit validates the latest known prefix. Earlier known prefixes are immutable.
-- Equal effective instants are one inclusive window, just as they are in the financial reader.
CREATE FUNCTION finance_native_check_source_prefixes() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE source_id UUID; source_kind TEXT; capacity NUMERIC;
BEGIN
  IF NEW.action='allocation.create' THEN
    SELECT coalesce(credit_id,settlement_id),CASE WHEN credit_id IS NULL THEN 'settlement' ELSE 'credit' END
      INTO STRICT source_id,source_kind FROM finance_native_allocations WHERE operation_id=NEW.id;
  ELSIF NEW.action='allocation.reverse' THEN
    SELECT coalesce(a.credit_id,a.settlement_id),CASE WHEN a.credit_id IS NULL THEN 'settlement' ELSE 'credit' END
      INTO STRICT source_id,source_kind FROM finance_native_allocation_reversals r
      JOIN finance_native_allocations a ON a.id=r.allocation_id WHERE r.operation_id=NEW.id;
  ELSIF NEW.action='refund.record' THEN
    SELECT coalesce(credit_id,settlement_id),CASE WHEN credit_id IS NULL THEN 'settlement' ELSE 'credit' END
      INTO STRICT source_id,source_kind FROM finance_native_refunds WHERE operation_id=NEW.id;
  ELSE RETURN NULL; END IF;
  IF source_kind='credit' THEN SELECT gross_amount INTO STRICT capacity FROM finance_native_final_documents
    WHERE ledger_id=NEW.ledger_id AND kind='credit' AND id=source_id;
  ELSE SELECT amount INTO STRICT capacity FROM finance_native_settlements WHERE ledger_id=NEW.ledger_id AND id=source_id; END IF;
  IF EXISTS (WITH allocations AS (SELECT * FROM finance_native_allocations WHERE ledger_id=NEW.ledger_id
        AND CASE source_kind WHEN 'credit' THEN credit_id ELSE settlement_id END=source_id),
    changes AS (SELECT operation_id,amount FROM allocations UNION ALL SELECT r.operation_id,-a.amount FROM allocations a
      JOIN finance_native_allocation_reversals r ON r.ledger_id=a.ledger_id AND r.allocation_id=a.id UNION ALL
      SELECT operation_id,amount FROM finance_native_refunds WHERE ledger_id=NEW.ledger_id
        AND CASE source_kind WHEN 'credit' THEN credit_id ELSE settlement_id END=source_id),
    balances AS (SELECT sum(sum(c.amount)) OVER (ORDER BY e.effective_at) used FROM changes c
      JOIN finance_native_events e ON e.ledger_id=NEW.ledger_id AND e.operation_id=c.operation_id GROUP BY e.effective_at)
    SELECT 1 FROM balances WHERE used<0 OR used>capacity) THEN
    RAISE EXCEPTION 'historical source capacity exceeded' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_native_check_source_prefixes AFTER INSERT ON finance_native_operations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_check_source_prefixes();

CREATE OR REPLACE FUNCTION finance_native_preparation_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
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
    OR (NEW.command->>'ledgerId')::uuid IS DISTINCT FROM NEW.ledger_id
    OR (NEW.command->>'key')::uuid IS DISTINCT FROM op.key
    OR (NEW.command->>'seriesId')::uuid IS DISTINCT FROM d.series_id
    OR EXISTS(SELECT 1 FROM finance_native_events WHERE ledger_id=NEW.ledger_id AND operation_id=op.id) THEN
    RAISE EXCEPTION 'native preparation requires exact original document operation' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

-- Bind the stored preparation to the complete command and rule input before closing its receipt.
CREATE FUNCTION finance_native_prepared_command_matches() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE d finance_native_documents; evidence JSONB; op finance_native_operations; configuration JSONB;
  expected_hash TEXT; expected_command JSONB; correction JSONB; draft_hash TEXT;
BEGIN
  SELECT * INTO STRICT d FROM finance_native_documents WHERE ledger_id=NEW.ledger_id AND id=NEW.document_id;
  SELECT * INTO STRICT op FROM finance_native_operations WHERE ledger_id=NEW.ledger_id AND id=NEW.operation_id;
  SELECT e.rules->'input' INTO STRICT evidence FROM finance_native_document_evidence e WHERE e.document_id=d.id;
  SELECT v.configuration INTO STRICT configuration FROM finance_native_issuer_versions v
    WHERE v.ledger_id=d.ledger_id AND v.issuer_id=d.issuer_id AND v.version=d.issuer_version;
  expected_command := jsonb_build_object('contractVersion',1,'ledgerId',d.ledger_id,'key',op.key,
    'seriesId',d.series_id,'issuer',configuration->'reference');
  IF d.kind='invoice' THEN
    SELECT e.content_hash INTO STRICT draft_hash FROM finance_draft_events e JOIN finance_native_ledgers l
      ON l.organization_id=e.organization_id AND l.team_id=e.team_id AND l.id=d.ledger_id
      WHERE e.draft_id=d.source_draft_id AND e.revision=d.source_draft_revision;
    expected_command := expected_command || jsonb_build_object('draftId',d.source_draft_id,
      'expectedDraftRevision',d.source_draft_revision,'expectedDraftHash',draft_hash,'facts',evidence->'facts');
  ELSE
    SELECT jsonb_object_agg(field,evidence->field) INTO correction FROM unnest(ARRAY['correctionCase','eventDate',
      'vatStatusUnchanged','refundOrOffsetDate','accountingPeriodEnd','vatPeriodEnd','retentionExtensionThrough','legalHold']) field;
    expected_command := expected_command || jsonb_build_object('originalInvoiceId',d.original_invoice_id,'issueDate',d.issue_date::text,
      'reason',d.reason,'lines',evidence->'lines','correction',correction,'expectedCorrectionSequence',NEW.command->>'expectedCorrectionSequence');
  END IF;
  expected_hash := encode(sha256(convert_to(finance_native_artifact_canonical(jsonb_build_object(
    'commitmentVersion','finance-native-command-v1','contractVersion',1,'action',op.action,'command',expected_command)),'UTF8')),'hex');
  IF expected_hash IS DISTINCT FROM NEW.input_hash OR expected_command IS DISTINCT FROM NEW.command THEN
    RAISE EXCEPTION 'reviewed command differs from numbered preparation' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_native_prepared_command_matches AFTER INSERT ON finance_native_document_preparations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_prepared_command_matches();

CREATE FUNCTION finance_native_check_correction_prefixes(ledger UUID, document UUID, issue_instant TIMESTAMP)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE d finance_native_documents; parent finance_native_final_documents; reviewed TEXT; previous BIGINT; first_issued TIMESTAMP;
  tax_rate INTEGER; original_country TEXT;
BEGIN
  SELECT * INTO STRICT d FROM finance_native_documents WHERE ledger_id=ledger AND id=document;
  IF d.kind <> 'credit' THEN RETURN; END IF;
  SELECT * INTO STRICT parent FROM finance_native_final_documents WHERE id=d.original_invoice_id AND ledger_id=d.ledger_id;
  SELECT issue_occurred_at INTO STRICT first_issued FROM finance_native_legal_finalizations WHERE document_id=parent.id;
  SELECT p.command->>'expectedCorrectionSequence' INTO STRICT reviewed FROM finance_native_document_preparations p
    WHERE p.document_id=d.id;
  SELECT coalesce(max(e.sequence),0) INTO previous FROM finance_native_final_documents c
    JOIN finance_native_legal_finalizations f ON f.document_id=c.id JOIN finance_native_events e ON e.operation_id=f.operation_id
    WHERE c.original_invoice_id=parent.id AND c.id<>d.id;
  SELECT e.rules->'input'->'issuer'->>'issuingCountryCode',
    CASE WHEN e.rules->'input'->'facts'->>'taxTreatment'='domestic_standard' THEN
      CASE e.rules->'input'->'issuer'->>'issuingCountryCode' WHEN 'GB' THEN 20 WHEN 'CZ' THEN 21 END END
    INTO STRICT original_country,tax_rate FROM finance_native_document_evidence e WHERE e.document_id=parent.id;
  -- At preparation, only the proposed day is known. Later finalization checks the actual instant.
  issue_instant := coalesce(issue_instant,greatest(d.issue_date::timestamp,first_issued));
  IF EXISTS (SELECT 1 FROM finance_native_document_components c WHERE c.document_id=d.id
    AND NOT EXISTS (SELECT 1 FROM finance_native_document_components p WHERE p.document_id=parent.id
      AND p.line_id=c.line_id AND p.kind=c.kind AND p.component_id=c.component_id)) THEN
    RAISE EXCEPTION 'unknown correction component' USING ERRCODE='23514'; END IF;
  IF reviewed IS DISTINCT FROM previous::text OR issue_instant<first_issued THEN
    RAISE EXCEPTION 'correction no longer matches issued original and reviewed history' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH credits AS (
    SELECT c.id, f.issue_occurred_at instant FROM finance_native_final_documents c
      JOIN finance_native_legal_finalizations f ON f.document_id=c.id
      WHERE c.original_invoice_id=parent.id AND c.id<>d.id
    UNION ALL SELECT d.id,issue_instant),
    change AS (SELECT c.instant,x.line_id,x.kind,x.component_id,sum(x.amount) amount FROM credits c
      JOIN finance_native_document_components x ON x.document_id=c.id GROUP BY 1,2,3,4),
    boundaries AS (SELECT DISTINCT instant FROM change WHERE instant>=issue_instant),
    used AS (SELECT t.instant,p.line_id,p.kind,p.component_id,p.amount original_amount,coalesce(sum(x.amount),0) amount
      FROM boundaries t CROSS JOIN finance_native_document_components p LEFT JOIN change x ON x.line_id=p.line_id
        AND x.kind=p.kind AND x.component_id=p.component_id AND x.instant<=t.instant
      WHERE p.document_id=parent.id GROUP BY t.instant,p.line_id,p.kind,p.component_id,p.amount)
    SELECT 1 FROM used part JOIN used net ON net.instant=part.instant AND net.line_id=part.line_id AND net.kind='net'
      WHERE part.amount>part.original_amount OR part.amount<0 OR (part.kind='tax'
        AND part.amount<>coalesce(round(part.original_amount*net.amount/nullif(net.original_amount,0),
          finance_native_precision(d.currency)),0))
        OR (part.kind='tax' AND tax_rate IS NOT NULL AND net.amount>0 AND net.amount<net.original_amount
          AND (part.amount<>round(net.amount*tax_rate/100,finance_native_precision(d.currency))
            OR part.original_amount-part.amount<>round((net.original_amount-net.amount)*tax_rate/100,
              finance_native_precision(d.currency))))
    UNION ALL
    SELECT 1 FROM used WHERE original_country='CZ' AND tax_rate IS NOT NULL
      GROUP BY instant HAVING parent.tax_amount-coalesce(sum(amount) FILTER (WHERE kind='tax'),0)
        <> round((parent.net_amount-sum(amount) FILTER (WHERE kind='net'))*tax_rate/100,
          finance_native_precision(d.currency))) THEN
    RAISE EXCEPTION 'historical issued credit component capacity exceeded' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION finance_native_final_correction_prefixes() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='finance_native_document_preparations' THEN
    PERFORM finance_native_check_correction_prefixes(NEW.ledger_id,NEW.document_id,NULL);
  ELSE
    PERFORM finance_native_check_correction_prefixes(NEW.ledger_id,NEW.document_id,NEW.issue_occurred_at);
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_native_preparation_correction_prefixes AFTER INSERT ON finance_native_document_preparations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_final_correction_prefixes();
CREATE CONSTRAINT TRIGGER finance_native_final_correction_prefixes AFTER INSERT ON finance_native_legal_finalizations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_final_correction_prefixes();

COMMIT;
