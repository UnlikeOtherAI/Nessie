BEGIN;

CREATE TABLE "email_body_images" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "source_attachment_id" UUID NOT NULL,
    "variant" TEXT NOT NULL,
    "rendition_attachment_id" UUID NOT NULL,
    "mime" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "public_key" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_body_images_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_body_images_variant_check" CHECK ("variant" IN ('plain', 'play')),
    CONSTRAINT "email_body_images_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "email_body_images_source_attachment_id_fkey" FOREIGN KEY ("source_attachment_id") REFERENCES "attachments"("id") ON DELETE NO ACTION ON UPDATE CASCADE,
    CONSTRAINT "email_body_images_rendition_attachment_id_fkey" FOREIGN KEY ("rendition_attachment_id") REFERENCES "attachments"("id") ON DELETE NO ACTION ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "email_body_images_org_source_variant_key"
    ON "email_body_images" ("organization_id", "source_attachment_id", "variant");
CREATE INDEX "email_body_images_source_attachment_id_idx" ON "email_body_images" ("source_attachment_id");
CREATE INDEX "email_body_images_rendition_attachment_id_idx" ON "email_body_images" ("rendition_attachment_id");

CREATE TABLE "document_public_links" (
    "id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID,
    "page_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "revoked_by_id" UUID,

    CONSTRAINT "document_public_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "document_public_links_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "document_public_links_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "knowledge_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "document_public_links_token_key" ON "document_public_links" ("token");
CREATE UNIQUE INDEX "document_public_links_active_page_key"
    ON "document_public_links" ("page_id") WHERE "revoked_at" IS NULL;
CREATE INDEX "document_public_links_organization_id_team_id_idx"
    ON "document_public_links" ("organization_id", "team_id");
CREATE INDEX "document_public_links_page_id_idx" ON "document_public_links" ("page_id");

ALTER TABLE "email_signature_templates"
    ADD COLUMN "design" JSONB,
    ADD COLUMN "apply_to_all" BOOLEAN NOT NULL DEFAULT true;

UPDATE "email_signature_templates"
SET "apply_to_all" = false
WHERE "body_markdown" ~ '[^[:space:]]';

ALTER TABLE "email_signature_images"
    ADD COLUMN "width" INTEGER,
    ADD COLUMN "height" INTEGER;

ALTER TABLE "outbox_items"
    DROP CONSTRAINT "outbox_items_failure_code_check",
    ADD CONSTRAINT "outbox_items_failure_code_check"
    CHECK ("failure_code" IS NULL OR "failure_code" IN ('credits', 'address', 'held', 'sender', 'authorization', 'rejected', 'interrupted', 'media'));

COMMIT;
