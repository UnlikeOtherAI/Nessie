-- Nessie Support: reports from any team's chat, filed with the support team's
-- Clients and answered in each reporter's direct message
-- (docs/standards/nessie-support.md).
ALTER TYPE "CommsEndpointProvider" ADD VALUE 'nessie';
ALTER TYPE "ChannelSystemType" ADD VALUE 'nessie_support';

-- A reporter's Nessie Support direct message is a private DM keyed
-- nsupport:<organisation>:<user>:<team>. The arm compares the type as text:
-- the value added above cannot be used as an enum literal before this commits.
ALTER TABLE "channels" DROP CONSTRAINT "channels_personal_assistant_surface_chk";
ALTER TABLE "channels" ADD CONSTRAINT "channels_personal_assistant_surface_chk" CHECK ((((system_channel_type IS NULL) AND ((dm_key IS NULL) OR (dm_key !~~ 'agent:%'::text) OR ((type = 'dm'::public."ChannelType") AND (visibility = 'private'::public."ChannelVisibility") AND (dm_key ~ '^agent:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text)))) OR ((type = 'dm'::public."ChannelType") AND (visibility = 'private'::public."ChannelVisibility") AND (dm_key ~~ 'pa:%'::text)) OR ((system_channel_type = 'external_agent'::public."ChannelSystemType") AND (type = 'dm'::public."ChannelType") AND (visibility = 'private'::public."ChannelVisibility") AND (dm_key ~~ 'extagent:%'::text)) OR ((system_channel_type = 'agent_email'::public."ChannelSystemType") AND (type = 'standard'::public."ChannelType") AND (dm_key IS NULL)) OR ((system_channel_type = 'system_agent'::public."ChannelSystemType") AND (type = 'dm'::public."ChannelType") AND (visibility = 'private'::public."ChannelVisibility") AND (dm_key ~~ 'gagent:%'::text)) OR ((system_channel_type = 'client_channel'::public."ChannelSystemType") AND (type = 'standard'::public."ChannelType") AND (dm_key IS NULL)) OR ((system_channel_type::text = 'nessie_support') AND (type = 'dm'::public."ChannelType") AND (visibility = 'private'::public."ChannelVisibility") AND (dm_key ~~ 'nsupport:%'::text))));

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
