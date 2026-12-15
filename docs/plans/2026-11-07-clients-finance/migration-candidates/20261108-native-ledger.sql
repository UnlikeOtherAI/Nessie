-- UNAPPLIED / UNVERIFIED migration candidate. Not a canonical Prisma migration.
-- Coordinator must execute on isolated Maxis PostgreSQL, verify invariants/drift, then install
-- these verified bytes in a NEW canonical migration before its first commit. Never run on shared/live DB.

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
