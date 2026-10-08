-- AlterEnum
ALTER TYPE "CommsEndpointProvider" ADD VALUE 'sms';

-- CreateTable
CREATE TABLE "sms_businesses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "details" JSONB NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sms_businesses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_applications" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "country" CHAR(2) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "regulation_sid" TEXT,
    "bundle_sid" TEXT,
    "end_user_sid" TEXT,
    "requirements" JSONB NOT NULL,
    "fields" JSONB NOT NULL,
    "document_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "issues" JSONB NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "valid_until" TIMESTAMP(3),
    "checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sms_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_documents" (
    "id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "provider_sid" TEXT,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "digest" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "attributes" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ready',
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sms_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_numbers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "account_sid" TEXT NOT NULL,
    "provider_sid" TEXT,
    "number" TEXT NOT NULL,
    "country" CHAR(2) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'setup',
    "service_sid" TEXT,
    "routing_ready" BOOLEAN NOT NULL DEFAULT false,
    "registration_ready" BOOLEAN NOT NULL DEFAULT false,
    "smart_encoding" BOOLEAN NOT NULL DEFAULT false,
    "validity_period" INTEGER NOT NULL DEFAULT 36000,
    "destinations" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sms_numbers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_allocations" (
    "id" UUID NOT NULL,
    "number_id" UUID NOT NULL,
    "endpoint_id" UUID NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),

    CONSTRAINT "sms_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_operations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "application_id" UUID,
    "number_id" UUID,
    "actor_user_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "input" JSONB NOT NULL,
    "error_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sms_operations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_receipts" (
    "id" UUID NOT NULL,
    "account_sid" TEXT NOT NULL,
    "message_sid" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "allocation_id" UUID,
    "fields" JSONB NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "sms_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sms_opt_outs" (
    "number_id" UUID NOT NULL,
    "address" TEXT NOT NULL,
    "opted_out" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "sms_opt_outs_pkey" PRIMARY KEY ("number_id","address")
);

-- CreateIndex
CREATE INDEX "sms_businesses_organization_id_archived_idx" ON "sms_businesses"("organization_id", "archived");

-- CreateIndex
CREATE UNIQUE INDEX "sms_applications_bundle_sid_key" ON "sms_applications"("bundle_sid");

-- CreateIndex
CREATE UNIQUE INDEX "sms_applications_business_id_country_key" ON "sms_applications"("business_id", "country");

-- CreateIndex
CREATE UNIQUE INDEX "sms_documents_provider_sid_key" ON "sms_documents"("provider_sid");

-- CreateIndex
CREATE INDEX "sms_documents_business_id_kind_idx" ON "sms_documents"("business_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "sms_numbers_provider_sid_key" ON "sms_numbers"("provider_sid");

-- CreateIndex
CREATE UNIQUE INDEX "sms_numbers_service_sid_key" ON "sms_numbers"("service_sid");

-- CreateIndex
CREATE INDEX "sms_numbers_organization_id_status_idx" ON "sms_numbers"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sms_allocations_endpoint_id_key" ON "sms_allocations"("endpoint_id");

-- CreateIndex
CREATE INDEX "sms_allocations_number_id_ended_at_idx" ON "sms_allocations"("number_id", "ended_at");

-- CreateIndex
CREATE INDEX "sms_operations_state_updated_at_idx" ON "sms_operations"("state", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "sms_operations_organization_id_key_key" ON "sms_operations"("organization_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "sms_receipts_account_sid_message_sid_kind_key" ON "sms_receipts"("account_sid", "message_sid", "kind");

-- AddForeignKey
ALTER TABLE "sms_businesses" ADD CONSTRAINT "sms_businesses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_applications" ADD CONSTRAINT "sms_applications_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "sms_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_documents" ADD CONSTRAINT "sms_documents_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "sms_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_numbers" ADD CONSTRAINT "sms_numbers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_numbers" ADD CONSTRAINT "sms_numbers_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "sms_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_numbers" ADD CONSTRAINT "sms_numbers_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "sms_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_allocations" ADD CONSTRAINT "sms_allocations_number_id_fkey" FOREIGN KEY ("number_id") REFERENCES "sms_numbers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_allocations" ADD CONSTRAINT "sms_allocations_endpoint_id_fkey" FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_operations" ADD CONSTRAINT "sms_operations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_operations" ADD CONSTRAINT "sms_operations_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "sms_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_operations" ADD CONSTRAINT "sms_operations_number_id_fkey" FOREIGN KEY ("number_id") REFERENCES "sms_numbers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_receipts" ADD CONSTRAINT "sms_receipts_allocation_id_fkey" FOREIGN KEY ("allocation_id") REFERENCES "sms_allocations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sms_opt_outs" ADD CONSTRAINT "sms_opt_outs_number_id_fkey" FOREIGN KEY ("number_id") REFERENCES "sms_numbers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One current allocation and one live exact number per provider account.
CREATE UNIQUE INDEX sms_allocations_current ON sms_allocations(number_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX sms_numbers_live ON sms_numbers(account_sid, number) WHERE status <> 'released';
ALTER TABLE sms_numbers ADD CONSTRAINT sms_numbers_mobile_country CHECK (country ~ '^[A-Z]{2}$');
ALTER TABLE sms_numbers ADD CONSTRAINT sms_numbers_validity CHECK (validity_period BETWEEN 1 AND 36000);