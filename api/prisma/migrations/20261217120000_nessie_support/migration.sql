-- Nessie Support: reports from any team's chat, filed with the support team's
-- Clients and answered in each reporter's direct message
-- (docs/standards/nessie-support.md).
ALTER TYPE "CommsEndpointProvider" ADD VALUE 'nessie';
ALTER TYPE "ChannelSystemType" ADD VALUE 'nessie_support';

ALTER TABLE "agent_cards" ADD COLUMN "support_report" JSONB;

ALTER TABLE "feedback"
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'person',
  ADD COLUMN "team_id" UUID,
  ADD COLUMN "card_id" UUID,
  ADD COLUMN "support_channel_id" UUID,
  ADD COLUMN "provenance" JSONB,
  ADD COLUMN "replied_at" TIMESTAMP(3);
CREATE UNIQUE INDEX "feedback_card_id_key" ON "feedback"("card_id");
CREATE INDEX "feedback_support_channel_id_replied_at_idx" ON "feedback"("support_channel_id", "replied_at");

CREATE TABLE "comms_nessie_support_links" (
  "id" UUID NOT NULL,
  "endpoint_id" UUID NOT NULL,
  "stream_id" UUID NOT NULL,
  "source_organization_id" UUID NOT NULL,
  "source_team_id" UUID NOT NULL,
  "source_user_id" UUID NOT NULL,
  "support_channel_id" UUID NOT NULL,
  "uoa_subject" TEXT,
  "name" TEXT,
  "email" TEXT,
  "team_name" TEXT,
  "organization_name" TEXT,
  "provenance" JSONB,
  "crm_identity_user_id" UUID,
  "crm_identity_uoa_identity" JSONB,
  "crm_captured_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "comms_nessie_support_links_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "comms_nessie_support_links_stream_id_key" ON "comms_nessie_support_links"("stream_id");
CREATE UNIQUE INDEX "comms_nessie_support_links_support_channel_id_key" ON "comms_nessie_support_links"("support_channel_id");
CREATE UNIQUE INDEX "comms_nessie_support_links_endpoint_id_source_user_id_source_team_id_key"
  ON "comms_nessie_support_links"("endpoint_id", "source_user_id", "source_team_id");
ALTER TABLE "comms_nessie_support_links" ADD CONSTRAINT "comms_nessie_support_links_endpoint_id_fkey"
  FOREIGN KEY ("endpoint_id") REFERENCES "comms_endpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_nessie_support_links" ADD CONSTRAINT "comms_nessie_support_links_stream_id_fkey"
  FOREIGN KEY ("stream_id") REFERENCES "comms_streams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_nessie_support_links" ADD CONSTRAINT "comms_nessie_support_links_support_channel_id_fkey"
  FOREIGN KEY ("support_channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
