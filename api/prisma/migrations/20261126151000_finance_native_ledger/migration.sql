-- Team ledgers, numbered documents, settlement history, retained evidence and current policy fences.
BEGIN;
CREATE TABLE "finance_native_ledgers" (
  "id" UUID NOT NULL, "organization_id" UUID NOT NULL, "team_id" UUID NOT NULL,
  "last_sequence" BIGINT NOT NULL DEFAULT 0, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "finance_native_ledgers_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_issuers" (
  "id" UUID NOT NULL, "ledger_id" UUID NOT NULL, CONSTRAINT "finance_native_issuers_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_issuer_versions" (
  "ledger_id" UUID NOT NULL, "issuer_id" UUID NOT NULL, "version" INTEGER NOT NULL,
  "configuration" JSONB NOT NULL, "configuration_hash" TEXT NOT NULL, "operation_id" UUID NOT NULL,
  CONSTRAINT "finance_native_issuer_versions_pkey" PRIMARY KEY ("ledger_id","issuer_id","version")
);
CREATE TABLE "finance_native_series" (
  "id" UUID NOT NULL, "ledger_id" UUID NOT NULL, "issuer_id" UUID NOT NULL,
  "kind" TEXT NOT NULL, "prefix" TEXT NOT NULL, "first_number" BIGINT NOT NULL,
  "next_number" BIGINT NOT NULL, "numbering_policy" JSONB NOT NULL, "operation_id" UUID NOT NULL,
  CONSTRAINT "finance_native_series_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_operations" (
  "id" UUID NOT NULL, "ledger_id" UUID NOT NULL, "key" UUID NOT NULL,
  "writer_transaction_id" TEXT NOT NULL DEFAULT (pg_current_xact_id())::text,
  "contract_version" INTEGER NOT NULL, "input_hash" TEXT NOT NULL, "human_subject" TEXT NOT NULL,
  "agent_id" UUID, "action" TEXT NOT NULL, "result_id" UUID NOT NULL,
  CONSTRAINT "finance_native_operations_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_documents" (
  "id" UUID NOT NULL, "ledger_id" UUID NOT NULL, "issuer_id" UUID NOT NULL,
  "issuer_version" INTEGER NOT NULL, "kind" TEXT NOT NULL, "series_id" UUID NOT NULL,
  "series_number" BIGINT NOT NULL DEFAULT 0, "number" TEXT NOT NULL DEFAULT '', "source_draft_id" UUID,
  "source_draft_revision" INTEGER, "original_invoice_id" UUID, "reason" TEXT,
  "debtor_binding_id" UUID NOT NULL, "economic_debtor" JSONB NOT NULL, "issue_date" DATE NOT NULL,
  "due_date" DATE, "currency" TEXT NOT NULL, "net_amount" DECIMAL(21,3) NOT NULL,
  "tax_amount" DECIMAL(21,3) NOT NULL, "gross_amount" DECIMAL(21,3) NOT NULL, "content" JSONB NOT NULL,
  "calculation" JSONB NOT NULL, "policies" JSONB NOT NULL, "evidence_hash" TEXT NOT NULL,
  "operation_id" UUID NOT NULL, CONSTRAINT "finance_native_documents_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_document_components" (
  "ledger_id" UUID NOT NULL, "document_id" UUID NOT NULL, "line_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL, "component_id" TEXT NOT NULL, "amount" DECIMAL(21,3) NOT NULL,
  CONSTRAINT "finance_native_document_components_pkey" PRIMARY KEY ("document_id","line_id","kind","component_id")
);
CREATE TABLE "finance_native_associations" (
  "id" UUID NOT NULL, "ledger_id" UUID NOT NULL, "document_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL, "binding_id" UUID NOT NULL, "client" JSONB NOT NULL,
  "reason" TEXT NOT NULL, "operation_id" UUID NOT NULL, CONSTRAINT "finance_native_associations_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_settlements" (
  "issuer_version" INTEGER NOT NULL, "id" UUID NOT NULL, "ledger_id" UUID NOT NULL,
  "issuer_id" UUID NOT NULL, "debtor_binding_id" UUID NOT NULL, "economic_debtor" JSONB NOT NULL,
  "payer" JSONB NOT NULL, "currency" TEXT NOT NULL, "amount" DECIMAL(21,3) NOT NULL,
  "received_date" DATE NOT NULL, "source_key" UUID NOT NULL, "evidence" JSONB NOT NULL,
  "operation_id" UUID NOT NULL, CONSTRAINT "finance_native_settlements_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_allocations" (
  "id" UUID NOT NULL, "ledger_id" UUID NOT NULL, "settlement_id" UUID,
  "credit_id" UUID, "invoice_id" UUID NOT NULL, "currency" TEXT NOT NULL,
  "amount" DECIMAL(21,3) NOT NULL, "disputed_amount" DECIMAL(21,3), "effective_date" DATE NOT NULL,
  "operation_id" UUID NOT NULL, CONSTRAINT "finance_native_allocations_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_allocation_reversals" (
  "id" UUID NOT NULL, "ledger_id" UUID NOT NULL, "allocation_id" UUID NOT NULL,
  "effective_date" DATE NOT NULL, "reason" TEXT NOT NULL, "operation_id" UUID NOT NULL,
  CONSTRAINT "finance_native_allocation_reversals_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_refunds" (
  "id" UUID NOT NULL, "ledger_id" UUID NOT NULL, "settlement_id" UUID,
  "credit_id" UUID, "currency" TEXT NOT NULL, "amount" DECIMAL(21,3) NOT NULL,
  "refunded_date" DATE NOT NULL, "source_key" UUID NOT NULL, "evidence" JSONB NOT NULL,
  "operation_id" UUID NOT NULL, CONSTRAINT "finance_native_refunds_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "finance_native_events" (
  "ledger_id" UUID NOT NULL, "sequence" BIGINT NOT NULL, "operation_id" UUID NOT NULL,
  "kind" TEXT NOT NULL, "entity_id" UUID NOT NULL, "known_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "effective_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "finance_native_events_pkey" PRIMARY KEY ("ledger_id","sequence")
);
CREATE UNIQUE INDEX "finance_native_ledgers_organization_id_team_id_key" ON "finance_native_ledgers"("organization_id", "team_id");
CREATE UNIQUE INDEX "finance_native_issuers_ledger_id_key" ON "finance_native_issuers"("ledger_id");
CREATE UNIQUE INDEX "finance_native_issuers_ledger_id_id_key" ON "finance_native_issuers"("ledger_id", "id");
CREATE UNIQUE INDEX "finance_native_issuer_versions_ledger_id_operation_id_key" ON "finance_native_issuer_versions"("ledger_id", "operation_id");
CREATE UNIQUE INDEX "finance_native_series_ledger_id_id_key" ON "finance_native_series"("ledger_id", "id");
CREATE UNIQUE INDEX "finance_native_series_ledger_id_issuer_id_prefix_key" ON "finance_native_series"("ledger_id", "issuer_id", "prefix");
CREATE UNIQUE INDEX "finance_native_series_ledger_id_operation_id_key" ON "finance_native_series"("ledger_id", "operation_id");
CREATE UNIQUE INDEX "finance_native_operations_ledger_id_id_key" ON "finance_native_operations"("ledger_id", "id");
CREATE UNIQUE INDEX "finance_native_operations_ledger_id_writer_transaction_id_key"
  ON "finance_native_operations"("ledger_id", "writer_transaction_id");
CREATE UNIQUE INDEX "finance_native_operations_ledger_id_key_key" ON "finance_native_operations"("ledger_id", "key");
CREATE INDEX "finance_native_documents_ledger_id_kind_id_idx" ON "finance_native_documents"("ledger_id", "kind", "id");
CREATE INDEX "finance_native_documents_ledger_id_original_invoice_id_idx" ON "finance_native_documents"("ledger_id", "original_invoice_id");
CREATE UNIQUE INDEX "finance_native_documents_ledger_id_id_key" ON "finance_native_documents"("ledger_id", "id");
CREATE UNIQUE INDEX "finance_native_documents_source_draft_id_key" ON "finance_native_documents"("source_draft_id");
CREATE UNIQUE INDEX "finance_native_documents_series_id_series_number_key" ON "finance_native_documents"("series_id", "series_number");
CREATE UNIQUE INDEX "finance_native_documents_ledger_id_issuer_id_number_key" ON "finance_native_documents"("ledger_id", "issuer_id", "number");
CREATE UNIQUE INDEX "finance_native_documents_ledger_id_operation_id_key" ON "finance_native_documents"("ledger_id", "operation_id");
CREATE INDEX "finance_native_associations_ledger_id_binding_id_document_i_idx" ON "finance_native_associations"("ledger_id", "binding_id", "document_id");
CREATE UNIQUE INDEX "finance_native_associations_document_id_revision_key" ON "finance_native_associations"("document_id", "revision");
CREATE UNIQUE INDEX "finance_native_associations_ledger_id_operation_id_key" ON "finance_native_associations"("ledger_id", "operation_id");
CREATE UNIQUE INDEX "finance_native_settlements_ledger_id_id_key" ON "finance_native_settlements"("ledger_id", "id");
CREATE UNIQUE INDEX "finance_native_settlements_ledger_id_source_key_key" ON "finance_native_settlements"("ledger_id", "source_key");
CREATE UNIQUE INDEX "finance_native_settlements_ledger_id_operation_id_key" ON "finance_native_settlements"("ledger_id", "operation_id");
CREATE INDEX "finance_native_allocations_ledger_id_invoice_id_idx" ON "finance_native_allocations"("ledger_id", "invoice_id");
CREATE INDEX "finance_native_allocations_ledger_id_settlement_id_idx" ON "finance_native_allocations"("ledger_id", "settlement_id");
CREATE INDEX "finance_native_allocations_ledger_id_credit_id_idx" ON "finance_native_allocations"("ledger_id", "credit_id");
CREATE UNIQUE INDEX "finance_native_allocations_ledger_id_id_key" ON "finance_native_allocations"("ledger_id", "id");
CREATE UNIQUE INDEX "finance_native_allocations_ledger_id_operation_id_key" ON "finance_native_allocations"("ledger_id", "operation_id");
CREATE UNIQUE INDEX "finance_native_allocation_reversals_ledger_id_operation_id_key" ON "finance_native_allocation_reversals"("ledger_id", "operation_id");
CREATE UNIQUE INDEX "finance_native_allocation_reversals_ledger_id_allocation_id_key" ON "finance_native_allocation_reversals"("ledger_id", "allocation_id");
CREATE INDEX "finance_native_refunds_ledger_id_settlement_id_idx" ON "finance_native_refunds"("ledger_id", "settlement_id");
CREATE INDEX "finance_native_refunds_ledger_id_credit_id_idx" ON "finance_native_refunds"("ledger_id", "credit_id");
CREATE UNIQUE INDEX "finance_native_refunds_ledger_id_source_key_key" ON "finance_native_refunds"("ledger_id", "source_key");
CREATE UNIQUE INDEX "finance_native_refunds_ledger_id_operation_id_key" ON "finance_native_refunds"("ledger_id", "operation_id");
CREATE INDEX "finance_native_events_ledger_id_known_at_sequence_idx" ON "finance_native_events"("ledger_id", "known_at", "sequence");
CREATE INDEX "finance_native_events_ledger_id_effective_at_sequence_idx" ON "finance_native_events"("ledger_id", "effective_at", "sequence");
CREATE UNIQUE INDEX "finance_native_events_ledger_id_operation_id_key" ON "finance_native_events"("ledger_id", "operation_id");
ALTER TABLE "finance_native_ledgers" ADD CONSTRAINT "finance_native_ledgers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_ledgers" ADD CONSTRAINT "finance_native_ledgers_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_issuers" ADD CONSTRAINT "finance_native_issuers_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "finance_native_ledgers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_issuer_versions" ADD CONSTRAINT "finance_native_issuer_versions_ledger_id_issuer_id_fkey" FOREIGN KEY ("ledger_id", "issuer_id") REFERENCES "finance_native_issuers"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_issuer_versions" ADD CONSTRAINT "finance_native_issuer_versions_ledger_id_operation_id_fkey" FOREIGN KEY ("ledger_id", "operation_id") REFERENCES "finance_native_operations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_series" ADD CONSTRAINT "finance_native_series_ledger_id_issuer_id_fkey" FOREIGN KEY ("ledger_id", "issuer_id") REFERENCES "finance_native_issuers"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_series" ADD CONSTRAINT "finance_native_series_ledger_id_operation_id_fkey" FOREIGN KEY ("ledger_id", "operation_id") REFERENCES "finance_native_operations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_operations" ADD CONSTRAINT "finance_native_operations_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "finance_native_ledgers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_documents" ADD CONSTRAINT "finance_native_documents_ledger_id_issuer_id_issuer_versio_fkey" FOREIGN KEY ("ledger_id", "issuer_id", "issuer_version") REFERENCES "finance_native_issuer_versions"("ledger_id", "issuer_id", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_documents" ADD CONSTRAINT "finance_native_documents_ledger_id_series_id_fkey" FOREIGN KEY ("ledger_id", "series_id") REFERENCES "finance_native_series"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_documents" ADD CONSTRAINT "finance_native_documents_source_draft_id_source_draft_revi_fkey" FOREIGN KEY ("source_draft_id", "source_draft_revision") REFERENCES "finance_draft_events"("draft_id", "revision") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_documents" ADD CONSTRAINT "finance_native_documents_ledger_id_original_invoice_id_fkey" FOREIGN KEY ("ledger_id", "original_invoice_id") REFERENCES "finance_native_documents"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_documents" ADD CONSTRAINT "finance_native_documents_debtor_binding_id_fkey" FOREIGN KEY ("debtor_binding_id") REFERENCES "finance_client_bindings"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_documents" ADD CONSTRAINT "finance_native_documents_ledger_id_operation_id_fkey" FOREIGN KEY ("ledger_id", "operation_id") REFERENCES "finance_native_operations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_document_components" ADD CONSTRAINT "finance_native_document_components_ledger_id_document_id_fkey" FOREIGN KEY ("ledger_id", "document_id") REFERENCES "finance_native_documents"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_associations" ADD CONSTRAINT "finance_native_associations_ledger_id_document_id_fkey" FOREIGN KEY ("ledger_id", "document_id") REFERENCES "finance_native_documents"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_associations" ADD CONSTRAINT "finance_native_associations_binding_id_fkey" FOREIGN KEY ("binding_id") REFERENCES "finance_client_bindings"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_associations" ADD CONSTRAINT "finance_native_associations_ledger_id_operation_id_fkey" FOREIGN KEY ("ledger_id", "operation_id") REFERENCES "finance_native_operations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_settlements" ADD CONSTRAINT "finance_native_settlements_ledger_id_issuer_id_fkey" FOREIGN KEY ("ledger_id", "issuer_id") REFERENCES "finance_native_issuers"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_settlements" ADD CONSTRAINT "finance_native_settlements_debtor_binding_id_fkey" FOREIGN KEY ("debtor_binding_id") REFERENCES "finance_client_bindings"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_settlements" ADD CONSTRAINT "finance_native_settlements_ledger_id_operation_id_fkey" FOREIGN KEY ("ledger_id", "operation_id") REFERENCES "finance_native_operations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_settlements" ADD CONSTRAINT "finance_native_settlements_ledger_id_issuer_id_issuer_vers_fkey" FOREIGN KEY ("ledger_id", "issuer_id", "issuer_version") REFERENCES "finance_native_issuer_versions"("ledger_id", "issuer_id", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_allocations" ADD CONSTRAINT "finance_native_allocations_ledger_id_settlement_id_fkey" FOREIGN KEY ("ledger_id", "settlement_id") REFERENCES "finance_native_settlements"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_allocations" ADD CONSTRAINT "finance_native_allocations_ledger_id_credit_id_fkey" FOREIGN KEY ("ledger_id", "credit_id") REFERENCES "finance_native_documents"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_allocations" ADD CONSTRAINT "finance_native_allocations_ledger_id_invoice_id_fkey" FOREIGN KEY ("ledger_id", "invoice_id") REFERENCES "finance_native_documents"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_allocations" ADD CONSTRAINT "finance_native_allocations_ledger_id_operation_id_fkey" FOREIGN KEY ("ledger_id", "operation_id") REFERENCES "finance_native_operations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_allocation_reversals" ADD CONSTRAINT "finance_native_allocation_reversals_ledger_id_allocation_i_fkey" FOREIGN KEY ("ledger_id", "allocation_id") REFERENCES "finance_native_allocations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_allocation_reversals" ADD CONSTRAINT "finance_native_allocation_reversals_ledger_id_operation_id_fkey" FOREIGN KEY ("ledger_id", "operation_id") REFERENCES "finance_native_operations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_refunds" ADD CONSTRAINT "finance_native_refunds_ledger_id_settlement_id_fkey" FOREIGN KEY ("ledger_id", "settlement_id") REFERENCES "finance_native_settlements"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_refunds" ADD CONSTRAINT "finance_native_refunds_ledger_id_credit_id_fkey" FOREIGN KEY ("ledger_id", "credit_id") REFERENCES "finance_native_documents"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_refunds" ADD CONSTRAINT "finance_native_refunds_ledger_id_operation_id_fkey" FOREIGN KEY ("ledger_id", "operation_id") REFERENCES "finance_native_operations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_events" ADD CONSTRAINT "finance_native_events_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "finance_native_ledgers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "finance_native_events" ADD CONSTRAINT "finance_native_events_ledger_id_operation_id_fkey" FOREIGN KEY ("ledger_id", "operation_id") REFERENCES "finance_native_operations"("ledger_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- CHECK constraints supplement the strict public schemas; policy/actor admission stays in canonical services.
ALTER TABLE finance_native_ledgers ADD CHECK (last_sequence >= 0);
ALTER TABLE finance_native_operations ADD CHECK (contract_version = 1 AND input_hash ~ '^[a-f0-9]{64}$'
  AND length(human_subject) BETWEEN 1 AND 500 AND action IN ('issuer.configure','series.create','invoice.issue',
  'credit.issue','settlement.record','allocation.create','allocation.reverse','refund.record','association.remap'));
ALTER TABLE finance_native_issuer_versions ADD CHECK (version > 0 AND configuration_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE finance_native_series ADD CHECK (kind IN ('invoice','credit') AND prefix ~ '^[A-Z0-9/-]{0,32}$'
  AND first_number > 0 AND next_number >= first_number);
ALTER TABLE finance_native_documents ADD CHECK (kind IN ('invoice','credit') AND issuer_version > 0
  AND net_amount >= 0 AND tax_amount >= 0 AND gross_amount > 0 AND gross_amount = net_amount + tax_amount
  AND evidence_hash ~ '^[a-f0-9]{64}$' AND ((kind = 'invoice' AND source_draft_id IS NOT NULL
  AND source_draft_revision IS NOT NULL AND source_draft_revision > 0 AND original_invoice_id IS NULL AND reason IS NULL) OR (kind = 'credit'
  AND source_draft_id IS NULL AND source_draft_revision IS NULL AND original_invoice_id IS NOT NULL
  AND reason IS NOT NULL AND length(reason) BETWEEN 1 AND 500)));
ALTER TABLE finance_native_document_components ADD CHECK (amount >= 0 AND length(line_id) BETWEEN 1 AND 100
  AND ((kind = 'net' AND component_id = '') OR (kind = 'tax' AND length(component_id) BETWEEN 1 AND 100)));
ALTER TABLE finance_native_associations ADD CHECK (revision > 0 AND length(reason) BETWEEN 1 AND 500);
ALTER TABLE finance_native_settlements ADD CHECK (amount > 0 AND evidence->>'kind' IS NOT DISTINCT FROM 'manual'
  AND evidence->>'sourceKey' IS NOT DISTINCT FROM source_key::text AND jsonb_typeof(payer) = 'object');
ALTER TABLE finance_native_allocations ADD CHECK (num_nonnulls(settlement_id, credit_id) = 1 AND amount > 0
  AND (disputed_amount IS NULL OR disputed_amount BETWEEN 0 AND amount));
ALTER TABLE finance_native_allocation_reversals ADD CHECK (length(reason) BETWEEN 1 AND 500);
ALTER TABLE finance_native_refunds ADD CHECK (num_nonnulls(settlement_id, credit_id) = 1 AND amount > 0
  AND evidence->>'kind' IS NOT DISTINCT FROM 'manual' AND evidence->>'sourceKey' IS NOT DISTINCT FROM source_key::text);
CREATE FUNCTION finance_native_precision(currency TEXT) RETURNS INTEGER LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE currency WHEN 'GBP' THEN 2 WHEN 'EUR' THEN 2 WHEN 'USD' THEN 2 WHEN 'CZK' THEN 2
    WHEN 'JPY' THEN 0 WHEN 'KWD' THEN 3 END $$;
ALTER TABLE finance_native_documents ADD CHECK (finance_native_precision(currency) IS NOT NULL
  AND net_amount = round(net_amount, finance_native_precision(currency))
  AND tax_amount = round(tax_amount, finance_native_precision(currency)));
ALTER TABLE finance_native_settlements ADD CHECK (finance_native_precision(currency) IS NOT NULL
  AND amount = round(amount, finance_native_precision(currency)));
ALTER TABLE finance_native_allocations ADD CHECK (finance_native_precision(currency) IS NOT NULL
  AND amount = round(amount, finance_native_precision(currency))
  AND (disputed_amount IS NULL OR disputed_amount = round(disputed_amount, finance_native_precision(currency))));
ALTER TABLE finance_native_refunds ADD CHECK (finance_native_precision(currency) IS NOT NULL
  AND amount = round(amount, finance_native_precision(currency)));
CREATE FUNCTION finance_native_lock(ledger UUID) RETURNS VOID LANGUAGE plpgsql AS $$ BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'native writer requires READ COMMITTED' USING ERRCODE = '25001'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('finance-native:' || ledger, 0)) THEN
    RAISE EXCEPTION 'writer must acquire native ledger lock before rows' USING ERRCODE = '55P03'; END IF;
END $$;
CREATE FUNCTION finance_native_root_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM teams t JOIN projects p ON p.id = t.project_id
      WHERE t.id = NEW.team_id AND p.organization_id = NEW.organization_id FOR SHARE OF t,p;
    IF NEW.last_sequence <> 0 OR NOT FOUND THEN
      RAISE EXCEPTION 'invalid native ledger scope/counter' USING ERRCODE = '23514'; END IF;
  ELSIF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'last_sequence') IS DISTINCT FROM (to_jsonb(OLD) - 'last_sequence')
    OR NEW.last_sequence <> OLD.last_sequence + 1 THEN RAISE EXCEPTION 'immutable native ledger identity';
  END IF; RETURN NEW;
END $$;
CREATE TRIGGER finance_native_root_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_ledgers
  FOR EACH ROW EXECUTE FUNCTION finance_native_root_guard();
CREATE FUNCTION finance_native_scope_move_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF TG_TABLE_NAME = 'teams' THEN
    IF EXISTS (SELECT 1 FROM finance_native_ledgers l JOIN projects p ON p.id = NEW.project_id
      WHERE l.team_id = NEW.id AND l.organization_id <> p.organization_id) THEN
      RAISE EXCEPTION 'native ledger team cannot change organisation'; END IF;
  ELSIF EXISTS (SELECT 1 FROM finance_native_ledgers l JOIN teams t ON t.id = l.team_id
    WHERE t.project_id = NEW.id AND l.organization_id <> NEW.organization_id) THEN
    RAISE EXCEPTION 'native ledger project cannot change organisation'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER finance_native_team_scope BEFORE UPDATE OF project_id ON teams FOR EACH ROW EXECUTE FUNCTION finance_native_scope_move_guard();
CREATE TRIGGER finance_native_project_scope BEFORE UPDATE OF organization_id ON projects FOR EACH ROW EXECUTE FUNCTION finance_native_scope_move_guard();
CREATE FUNCTION finance_native_reference(ledger UUID, binding UUID, reference JSONB) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM finance_native_ledgers l JOIN finance_client_bindings b
  ON b.organization_id = l.organization_id AND b.team_id = l.team_id WHERE l.id = ledger AND b.id = binding
  AND reference->>'provider' = 'deepcrm' AND reference->>'organizationId' = l.organization_id::text
  AND reference->>'teamId' = l.team_id::text AND reference->>'authorityBindingId' = binding::text
  AND length(reference->>'nativeObjectId') BETWEEN 1 AND 200 AND length(reference->>'nativeRecordId') BETWEEN 1 AND 200) $$;
CREATE FUNCTION finance_native_insert_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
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
    expected := parent.kind || '.issue'; result := parent.id;
    IF NEW.client IS DISTINCT FROM parent.economic_debtor OR op <> parent.operation_id THEN
      RAISE EXCEPTION 'initial association must retain economic debtor' USING ERRCODE = '23514'; END IF;
  END IF; END IF;
  IF receipt.action <> expected OR receipt.result_id <> result OR EXISTS
    (SELECT 1 FROM finance_native_events WHERE operation_id = op) THEN
    RAISE EXCEPTION 'effect does not match open operation' USING ERRCODE = '23514'; END IF;
  IF TG_TABLE_NAME = 'finance_native_associations' THEN
    IF NOT finance_native_reference(NEW.ledger_id, NEW.binding_id, NEW.client)
      OR NEW.revision <> coalesce((SELECT max(revision) FROM finance_native_associations WHERE document_id = NEW.document_id),0) + 1 THEN
      RAISE EXCEPTION 'association scope/revision mismatch' USING ERRCODE = '23514'; END IF;
  ELSIF TG_TABLE_NAME = 'finance_native_settlements' THEN
    IF NOT finance_native_reference(NEW.ledger_id, NEW.debtor_binding_id, NEW.economic_debtor) THEN
      RAISE EXCEPTION 'settlement debtor scope mismatch' USING ERRCODE = '23514'; END IF;
  END IF; RETURN NEW;
END $$;
DO $$ DECLARE name TEXT; BEGIN FOREACH name IN ARRAY ARRAY['issuers','issuer_versions','operations',
  'document_components','associations','settlements','allocations','allocation_reversals','refunds'] LOOP
  EXECUTE format('CREATE TRIGGER finance_native_insert_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_%I FOR EACH ROW EXECUTE FUNCTION finance_native_insert_guard()', name);
END LOOP; END $$;
CREATE FUNCTION finance_native_series_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'next_number') = (to_jsonb(OLD) - 'next_number')
    AND NEW.next_number = OLD.next_number + 1 THEN PERFORM finance_native_lock(NEW.ledger_id); RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable native number series'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  IF NEW.next_number <> NEW.first_number OR NOT EXISTS (SELECT 1 FROM finance_native_operations o
    WHERE o.id = NEW.operation_id AND o.ledger_id = NEW.ledger_id AND o.action = 'series.create' AND o.result_id = NEW.id)
    OR EXISTS (SELECT 1 FROM finance_native_events WHERE operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'new series requires open matching receipt' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_native_series_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_series FOR EACH ROW EXECUTE FUNCTION finance_native_series_guard();
CREATE FUNCTION finance_native_document_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE series finance_native_series; scope finance_native_ledgers; BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable issued document'; END IF;
  SELECT * INTO STRICT scope FROM finance_native_ledgers WHERE id = NEW.ledger_id;
  IF NEW.kind = 'invoice' AND NOT pg_try_advisory_xact_lock(hashtextextended(
    'finance-drafts:' || scope.organization_id || ':' || scope.team_id, 0)) THEN
    RAISE EXCEPTION 'issue must acquire draft lock before ledger lock' USING ERRCODE = '55P03'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  SELECT * INTO STRICT series FROM finance_native_series WHERE id = NEW.series_id AND ledger_id = NEW.ledger_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM finance_native_operations o WHERE o.id = NEW.operation_id
    AND o.ledger_id = NEW.ledger_id AND o.action = NEW.kind || '.issue' AND o.result_id = NEW.id)
    OR NEW.issuer_version <> (SELECT max(version) FROM finance_native_issuer_versions WHERE issuer_id=NEW.issuer_id)
    OR NEW.policies->'numbering' IS DISTINCT FROM series.numbering_policy
    OR series.kind <> NEW.kind OR series.issuer_id <> NEW.issuer_id OR EXISTS
    (SELECT 1 FROM finance_native_events WHERE operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'document series/effect mismatch' USING ERRCODE = '23514'; END IF;
  NEW.series_number := series.next_number; NEW.number := series.prefix || series.next_number::text;
  UPDATE finance_native_series SET next_number = next_number + 1 WHERE id = series.id;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_native_document_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_documents FOR EACH ROW EXECUTE FUNCTION finance_native_document_guard();
CREATE FUNCTION finance_native_event_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE op finance_native_operations; date DATE; BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'immutable native event'; END IF;
  PERFORM finance_native_lock(NEW.ledger_id);
  SELECT * INTO STRICT op FROM finance_native_operations WHERE id = NEW.operation_id AND ledger_id = NEW.ledger_id;
  IF NEW.kind <> op.action OR NEW.entity_id <> op.result_id THEN RAISE EXCEPTION 'receipt event mismatch' USING ERRCODE = '23514'; END IF;
  IF op.action IN ('invoice.issue','credit.issue') THEN SELECT issue_date INTO date FROM finance_native_documents WHERE id = op.result_id;
  ELSIF op.action = 'settlement.record' THEN SELECT received_date INTO date FROM finance_native_settlements WHERE id = op.result_id;
  ELSIF op.action = 'allocation.create' THEN SELECT effective_date INTO date FROM finance_native_allocations WHERE id = op.result_id;
  ELSIF op.action = 'allocation.reverse' THEN SELECT effective_date INTO date FROM finance_native_allocation_reversals WHERE id = op.result_id;
  ELSIF op.action = 'refund.record' THEN SELECT refunded_date INTO date FROM finance_native_refunds WHERE id = op.result_id; END IF;
  NEW.known_at := greatest(clock_timestamp() AT TIME ZONE 'UTC', (SELECT known_at FROM finance_native_events
    WHERE ledger_id=NEW.ledger_id ORDER BY sequence DESC LIMIT 1));
  NEW.effective_at := coalesce(date::timestamp, NEW.known_at);
  UPDATE finance_native_ledgers SET last_sequence = last_sequence + 1 WHERE id = NEW.ledger_id RETURNING last_sequence INTO NEW.sequence;
  RETURN NEW;
END $$;
CREATE TRIGGER finance_native_event_guard BEFORE INSERT OR UPDATE OR DELETE ON finance_native_events FOR EACH ROW EXECUTE FUNCTION finance_native_event_guard();

CREATE FUNCTION finance_native_validate_document(document UUID) RETURNS VOID LANGUAGE plpgsql AS $$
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
    SELECT * INTO STRICT original FROM finance_native_documents WHERE id=d.original_invoice_id AND ledger_id=d.ledger_id;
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
CREATE FUNCTION finance_native_validate_capacity(ledger UUID) RETURNS VOID LANGUAGE plpgsql AS $$ BEGIN
  IF EXISTS (SELECT 1 FROM finance_native_documents c JOIN finance_native_document_components cc ON cc.document_id=c.id
    LEFT JOIN finance_native_document_components oc ON oc.document_id=c.original_invoice_id AND oc.line_id=cc.line_id
    AND oc.kind=cc.kind AND oc.component_id=cc.component_id WHERE c.ledger_id=ledger AND c.kind='credit' AND oc.document_id IS NULL)
    OR EXISTS (SELECT 1 FROM finance_native_documents c JOIN finance_native_document_components cc ON cc.document_id=c.id
    JOIN finance_native_document_components oc ON oc.document_id=c.original_invoice_id AND oc.line_id=cc.line_id
    AND oc.kind=cc.kind AND oc.component_id=cc.component_id WHERE c.ledger_id=ledger AND c.kind='credit'
    GROUP BY c.original_invoice_id,cc.line_id,cc.kind,cc.component_id,oc.amount HAVING sum(cc.amount)>oc.amount) THEN
    RAISE EXCEPTION 'correction component capacity exceeded' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH corrected AS (SELECT c.original_invoice_id invoice_id,cc.line_id,
    sum(cc.amount) FILTER (WHERE cc.kind='net') net FROM finance_native_documents c
    JOIN finance_native_document_components cc ON cc.document_id=c.id WHERE c.ledger_id=ledger AND c.kind='credit' GROUP BY 1,2)
    SELECT 1 FROM corrected x JOIN finance_native_documents d ON d.id=x.invoice_id
    JOIN finance_native_document_components n ON n.document_id=d.id AND n.line_id=x.line_id AND n.kind='net'
    WHERE x.net IS NULL OR x.net <= 0 OR n.amount <= 0 OR EXISTS (SELECT 1 FROM finance_native_document_components tax
      WHERE tax.document_id=d.id AND tax.line_id=x.line_id AND tax.kind='tax' AND
      coalesce((SELECT sum(cc.amount) FROM finance_native_documents c JOIN finance_native_document_components cc ON cc.document_id=c.id
        WHERE c.original_invoice_id=d.id AND cc.line_id=x.line_id AND cc.kind='tax' AND cc.component_id=tax.component_id),0)
        <> round(tax.amount*x.net/nullif(n.amount,0),finance_native_precision(d.currency)))) THEN
    RAISE EXCEPTION 'cumulative credit rounding conservation failed' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH sources AS (SELECT id, 'settlement' kind, issuer_id,economic_debtor,currency,amount,received_date date
    FROM finance_native_settlements WHERE ledger_id=ledger UNION ALL SELECT id,'credit',issuer_id,economic_debtor,currency,
    gross_amount,issue_date FROM finance_native_documents WHERE ledger_id=ledger AND kind='credit')
    SELECT 1 FROM finance_native_allocations a JOIN finance_native_documents d ON d.id=a.invoice_id
    LEFT JOIN sources s ON s.id=coalesce(a.settlement_id,a.credit_id) AND s.kind=CASE WHEN a.settlement_id IS NULL THEN 'credit' ELSE 'settlement' END
    WHERE a.ledger_id=ledger AND (s.id IS NULL OR d.kind<>'invoice' OR d.issuer_id<>s.issuer_id OR d.economic_debtor<>s.economic_debtor
      OR a.currency<>s.currency OR a.currency<>d.currency OR a.effective_date<greatest(d.issue_date,s.date))) THEN
    RAISE EXCEPTION 'incompatible allocation source/destination' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM finance_native_documents d JOIN finance_native_allocations a ON a.invoice_id=d.id
    WHERE d.ledger_id=ledger AND NOT EXISTS (SELECT 1 FROM finance_native_allocation_reversals r WHERE r.allocation_id=a.id)
    GROUP BY d.id,d.gross_amount HAVING sum(a.amount)>d.gross_amount) THEN
    RAISE EXCEPTION 'invoice capacity exceeded' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM finance_native_allocation_reversals r JOIN finance_native_allocations a ON a.id=r.allocation_id
    WHERE r.ledger_id=ledger AND r.effective_date<a.effective_date) THEN
    RAISE EXCEPTION 'reversal precedes allocation' USING ERRCODE='23514'; END IF;
  IF EXISTS (WITH sources AS (SELECT id,'settlement' kind,currency,amount,received_date date FROM finance_native_settlements WHERE ledger_id=ledger
    UNION ALL SELECT id,'credit',currency,gross_amount,issue_date FROM finance_native_documents WHERE ledger_id=ledger AND kind='credit')
    SELECT 1 FROM sources s WHERE coalesce((SELECT sum(a.amount) FROM finance_native_allocations a WHERE a.ledger_id=ledger
      AND CASE WHEN s.kind='credit' THEN a.credit_id=s.id ELSE a.settlement_id=s.id END AND NOT EXISTS
      (SELECT 1 FROM finance_native_allocation_reversals r WHERE r.allocation_id=a.id)),0) + coalesce((SELECT sum(r.amount)
      FROM finance_native_refunds r WHERE r.ledger_id=ledger AND CASE WHEN s.kind='credit' THEN r.credit_id=s.id ELSE r.settlement_id=s.id END),0)>s.amount)
    OR EXISTS (SELECT 1 FROM finance_native_refunds r LEFT JOIN finance_native_documents c ON c.id=r.credit_id
    LEFT JOIN finance_native_settlements s ON s.id=r.settlement_id WHERE r.ledger_id=ledger AND
    (r.currency IS DISTINCT FROM coalesce(c.currency,s.currency) OR (r.credit_id IS NOT NULL AND c.kind<>'credit')
      OR r.refunded_date<coalesce(c.issue_date,s.received_date))) THEN
    RAISE EXCEPTION 'source allocation/refund capacity or currency failed' USING ERRCODE='23514'; END IF;
END $$;

CREATE FUNCTION finance_native_receipt_complete() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE target TEXT; found BOOLEAN; BEGIN
  IF NOT EXISTS (SELECT 1 FROM finance_native_events e WHERE e.operation_id=NEW.id AND e.ledger_id=NEW.ledger_id
    AND e.kind=NEW.action AND e.entity_id=NEW.result_id) THEN
    RAISE EXCEPTION 'native receipt requires one matching event' USING ERRCODE='23514'; END IF;
  target := CASE NEW.action WHEN 'issuer.configure' THEN 'issuer_versions' WHEN 'series.create' THEN 'series'
    WHEN 'invoice.issue' THEN 'documents' WHEN 'credit.issue' THEN 'documents' WHEN 'settlement.record' THEN 'settlements'
    WHEN 'allocation.create' THEN 'allocations' WHEN 'allocation.reverse' THEN 'allocation_reversals'
    WHEN 'refund.record' THEN 'refunds' WHEN 'association.remap' THEN 'associations' END;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM finance_native_%I WHERE ledger_id=$1 AND operation_id=$2 AND %I=$3)',
    target, CASE WHEN NEW.action='issuer.configure' THEN 'issuer_id' ELSE 'id' END)
    INTO found USING NEW.ledger_id,NEW.id,NEW.result_id;
  IF NOT found THEN RAISE EXCEPTION 'native receipt requires committed effect' USING ERRCODE='23514'; END IF;
  IF NEW.action IN ('invoice.issue','credit.issue') THEN PERFORM finance_native_validate_document(NEW.result_id); END IF;
  PERFORM finance_native_validate_capacity(NEW.ledger_id); RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_native_receipt_complete AFTER INSERT ON finance_native_operations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_receipt_complete();
CREATE FUNCTION finance_native_counter_complete() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN
  IF TG_TABLE_NAME='finance_native_ledgers' THEN
    IF EXISTS (SELECT 1 FROM finance_native_ledgers l WHERE l.id=NEW.id AND l.last_sequence <>
      (SELECT count(*) FROM finance_native_events e WHERE e.ledger_id=l.id)) THEN
      RAISE EXCEPTION 'native sequence must match committed events' USING ERRCODE='23514'; END IF;
  ELSIF EXISTS (SELECT 1 FROM finance_native_series s WHERE s.id=NEW.id AND s.next_number-s.first_number <>
    (SELECT count(*) FROM finance_native_documents d WHERE d.series_id=s.id)) THEN
    RAISE EXCEPTION 'native numbers cannot have unexplained gaps' USING ERRCODE='23514'; END IF; RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_native_sequence_complete AFTER INSERT OR UPDATE ON finance_native_ledgers
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_counter_complete();
CREATE CONSTRAINT TRIGGER finance_native_series_complete AFTER INSERT OR UPDATE ON finance_native_series
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_native_counter_complete();

ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_issuer';
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_invoice';
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_credit';
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_settlement';
ALTER TYPE "PolicyResourceType" ADD VALUE 'finance_forecast';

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

CREATE FUNCTION finance_native_policy_lock_key(org_id UUID, resource TEXT, verb TEXT)
RETURNS BIGINT LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN resource IN ('finance_issuer','finance_invoice','finance_credit',
    'finance_settlement','finance_forecast')
    THEN hashtextextended('finance-native-policy:' || org_id::text || ':' || resource || ':' || verb, 0)
    ELSE NULL END
$$;

-- Shared locks let independent native ledgers proceed together. Every policy mutation takes
-- the exclusive equivalent, even for a newly inserted deny with no previously lockable row.
CREATE FUNCTION finance_native_lock_policy(org_id UUID, resource TEXT, verb TEXT)
RETURNS VOID LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE lock_key BIGINT;
BEGIN
  lock_key := finance_native_policy_lock_key(org_id, resource, verb);
  IF lock_key IS NULL THEN RAISE EXCEPTION 'unsupported native policy fence'; END IF;
  PERFORM pg_advisory_xact_lock_shared(lock_key);
END $$;

CREATE FUNCTION finance_native_policy_rule_fence()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE keys BIGINT[] := ARRAY[]::BIGINT[]; lock_key BIGINT;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    keys := array_append(keys, finance_native_policy_lock_key(
      OLD.organization_id, OLD.resource_type::text, OLD.action::text));
  END IF;
  IF TG_OP <> 'DELETE' THEN
    keys := array_append(keys, finance_native_policy_lock_key(
      NEW.organization_id, NEW.resource_type::text, NEW.action::text));
  END IF;
  -- A move fences both the removed and the newly applicable decision scope.
  FOR lock_key IN SELECT DISTINCT k FROM unnest(keys) AS k WHERE k IS NOT NULL ORDER BY k LOOP
    PERFORM pg_advisory_xact_lock(lock_key);
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_native_policy_rule_fence
BEFORE INSERT OR UPDATE OR DELETE ON policy_rules
FOR EACH ROW EXECUTE FUNCTION finance_native_policy_rule_fence();

CREATE FUNCTION finance_native_policy_binding_fence()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE old_rule UUID; new_rule UUID; parent RECORD;
  keys BIGINT[] := ARRAY[]::BIGINT[]; lock_key BIGINT;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_rule := OLD.policy_rule_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_rule := NEW.policy_rule_id; END IF;
  -- Lock the parents before deriving keys: a concurrent rule move cannot leave a binding
  -- mutation holding only its former key. A cascading deletion has already fenced its rule.
  FOR parent IN SELECT organization_id, resource_type, action FROM policy_rules
    WHERE id IN (old_rule, new_rule) ORDER BY id FOR SHARE LOOP
    keys := array_append(keys, finance_native_policy_lock_key(
      parent.organization_id, parent.resource_type::text, parent.action::text));
  END LOOP;
  FOR lock_key IN SELECT DISTINCT k FROM unnest(keys) AS k WHERE k IS NOT NULL ORDER BY k LOOP
    PERFORM pg_advisory_xact_lock(lock_key);
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_native_policy_binding_fence
BEFORE INSERT OR UPDATE OR DELETE ON policy_bindings
FOR EACH ROW EXECUTE FUNCTION finance_native_policy_binding_fence();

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
COMMIT;
