-- Parent integration additions. Unapplied and unaccepted; apply after all owned candidates.
-- Composite uniqueness is required by Prisma's scoped one-to-one preparation/finalization relations.
ALTER TABLE finance_native_document_preparations
  ADD CONSTRAINT native_preparation_document_key UNIQUE (ledger_id, document_id);
ALTER TABLE finance_native_legal_finalizations
  ADD CONSTRAINT native_finalization_document_key UNIQUE (ledger_id, document_id);
