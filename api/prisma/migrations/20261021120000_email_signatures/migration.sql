-- Company email signatures: one template per organisation, admin-defined merge fields,
-- each person's values, the template's published pictures and per-mailbox settings.
-- CreateTable
CREATE TABLE "email_signature_templates" (
    "organization_id" UUID NOT NULL,
    "body_markdown" TEXT NOT NULL DEFAULT '',
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_signature_templates_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "email_signature_fields" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_signature_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_signature_values" (
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "field_id" UUID NOT NULL,
    "value" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_signature_values_pkey" PRIMARY KEY ("organization_id","user_id","field_id")
);

-- CreateTable
CREATE TABLE "email_signature_images" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "attachment_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_signature_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mailbox_signature_settings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "mailbox_kind" TEXT NOT NULL,
    "mailbox_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "agent_identity" TEXT NOT NULL DEFAULT 'agent',
    "contact_user_id" UUID,
    "agent_subtitle" TEXT,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mailbox_signature_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "email_signature_fields_organization_id_position_idx" ON "email_signature_fields"("organization_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "email_signature_fields_organization_id_key_key" ON "email_signature_fields"("organization_id", "key");

-- CreateIndex
CREATE INDEX "email_signature_values_field_id_idx" ON "email_signature_values"("field_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_signature_images_organization_id_attachment_id_key" ON "email_signature_images"("organization_id", "attachment_id");

-- CreateIndex
CREATE INDEX "mailbox_signature_settings_organization_id_idx" ON "mailbox_signature_settings"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "mailbox_signature_settings_mailbox_kind_mailbox_id_key" ON "mailbox_signature_settings"("mailbox_kind", "mailbox_id");

-- AddForeignKey
ALTER TABLE "email_signature_templates" ADD CONSTRAINT "email_signature_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_signature_fields" ADD CONSTRAINT "email_signature_fields_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_signature_values" ADD CONSTRAINT "email_signature_values_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_signature_values" ADD CONSTRAINT "email_signature_values_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_signature_values" ADD CONSTRAINT "email_signature_values_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "email_signature_fields"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_signature_images" ADD CONSTRAINT "email_signature_images_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_signature_images" ADD CONSTRAINT "email_signature_images_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mailbox_signature_settings" ADD CONSTRAINT "mailbox_signature_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Vocabularies the application writes; the database refuses anything else.
ALTER TABLE "mailbox_signature_settings"
  ADD CONSTRAINT "mailbox_signature_settings_mailbox_kind_check"
    CHECK ("mailbox_kind" IN ('mailbox', 'comms', 'agent')),
  ADD CONSTRAINT "mailbox_signature_settings_agent_identity_check"
    CHECK ("agent_identity" IN ('person', 'agent'));
ALTER TABLE "email_signature_fields"
  ADD CONSTRAINT "email_signature_fields_key_check" CHECK ("key" ~ '^[A-Z][A-Z0-9_]{0,63}$');
