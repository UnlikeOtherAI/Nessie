-- Parent revision after Maxis probe 18; original integration candidate remains retained.
-- Parent integration additions. Unapplied and unaccepted; apply after all owned candidates.
-- Composite uniqueness is required by Prisma's scoped one-to-one preparation/finalization relations.
ALTER TABLE finance_native_document_preparations
  ADD CONSTRAINT native_preparation_document_key UNIQUE (ledger_id, document_id);
ALTER TABLE finance_native_legal_finalizations
  ADD CONSTRAINT native_finalization_document_key UNIQUE (ledger_id, document_id);

-- K01: bind every printed credit particular and amount to the sealed original and accepted correction.
-- Retains the complete original core guard; no evidence is rewritten or resealed.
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

-- Probe 18 found only these five additional drift names after all nine files executed.
-- Align PostgreSQL-truncated names with the actual Prisma datamodel; preserve every key.
ALTER TABLE finance_native_dispute_components
  RENAME CONSTRAINT finance_native_dispute_compon_invoice_id_line_id_kind_comp_fkey
  TO finance_native_dispute_components_invoice_id_line_id_kind__fkey;
ALTER TABLE finance_native_dispute_components
  RENAME CONSTRAINT finance_native_dispute_compon_ledger_id_dispute_id_invoice_fkey
  TO finance_native_dispute_components_ledger_id_dispute_id_inv_fkey;
ALTER TABLE finance_native_dispute_resolutions
  RENAME CONSTRAINT finance_native_dispute_resolu_ledger_id_dispute_id_invoice_fkey
  TO finance_native_dispute_resolutions_ledger_id_dispute_id_in_fkey;
ALTER INDEX finance_native_artifact_render_events_artifact_id_recorded_at_i
  RENAME TO finance_native_artifact_render_events_artifact_id_recorded__idx;
ALTER INDEX finance_native_dispute_resolu_ledger_id_dispute_id_invoice__key
  RENAME TO finance_native_dispute_resolutions_ledger_id_dispute_id_inv_key;
