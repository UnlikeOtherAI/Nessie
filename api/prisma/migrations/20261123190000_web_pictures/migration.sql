-- A picture an agent saved from a public web address. Its bytes came from the
-- public internet, so reading it records no disclosure source.
CREATE TABLE "web_pictures" (
    "attachment_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "source_url" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "web_pictures_pkey" PRIMARY KEY ("attachment_id")
);

CREATE INDEX "web_pictures_organization_id_idx" ON "web_pictures"("organization_id");

ALTER TABLE "web_pictures" ADD CONSTRAINT "web_pictures_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
