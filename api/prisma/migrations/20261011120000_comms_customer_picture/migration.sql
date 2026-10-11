-- A Facebook or Instagram customer's profile picture, stored through the
-- FileService by the stream's profile lookup (docs/standards/clients-meta-channels.md).
ALTER TABLE "comms_streams" ADD COLUMN "customer_picture_attachment_id" UUID,
ADD COLUMN "customer_picture_checked_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "comms_streams_customer_picture_attachment_id_key" ON "comms_streams"("customer_picture_attachment_id");

ALTER TABLE "comms_streams" ADD CONSTRAINT "comms_streams_customer_picture_attachment_id_fkey" FOREIGN KEY ("customer_picture_attachment_id") REFERENCES "attachments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
