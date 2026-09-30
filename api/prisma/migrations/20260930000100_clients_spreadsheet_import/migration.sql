-- CreateTable
CREATE TABLE "comms_customer_import_batches" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "owner_subject" TEXT NOT NULL,
    "team_id" UUID NOT NULL,
    "authority_id" UUID NOT NULL,
    "authority_updated_at" TIMESTAMP(3) NOT NULL,
    "provider" "CommsCrmProvider" NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'source',
    "source" JSONB NOT NULL,
    "source_attachment_id" UUID,
    "source_hash" TEXT NOT NULL,
    "staging_ciphertext" TEXT,
    "mapping_hash" TEXT,
    "schema_hash" TEXT,
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "lease_token" UUID,
    "lease_until" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "notice_code" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_customer_import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comms_customer_import_rows" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "code" TEXT,
    "property_key" TEXT,
    "record_key" JSONB,
    "idempotency_key" TEXT NOT NULL,
    "arguments_hash" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "comms_customer_import_rows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comms_customer_import_batches_organization_id_owner_subject_idx" ON "comms_customer_import_batches"("organization_id", "owner_subject", "created_at" DESC);

-- CreateIndex
CREATE INDEX "comms_customer_import_batches_expires_at_idx" ON "comms_customer_import_batches"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "comms_customer_import_rows_batch_id_ordinal_key" ON "comms_customer_import_rows"("batch_id", "ordinal");

-- AddForeignKey
ALTER TABLE "comms_customer_import_batches" ADD CONSTRAINT "comms_customer_import_batches_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comms_customer_import_rows" ADD CONSTRAINT "comms_customer_import_rows_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "comms_customer_import_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

