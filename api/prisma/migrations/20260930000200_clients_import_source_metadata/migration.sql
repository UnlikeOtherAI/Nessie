-- Pin immutable source attachment metadata without reopening staged file bytes.
ALTER TABLE "comms_customer_import_batches"
  ADD COLUMN "source_attachment_fingerprint" TEXT;
