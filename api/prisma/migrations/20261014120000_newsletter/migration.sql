-- Newsletter: campaigns, the delivery record of who each was sent to, opens
-- and clicks, the addresses a team's newsletters skip, saved templates, the
-- team's settings and the pictures a sent email shows
-- (docs/standards/newsletter.md).

CREATE TABLE "newsletter_campaigns" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL DEFAULT '',
    "preview_text" TEXT NOT NULL DEFAULT '',
    "from_name" TEXT NOT NULL DEFAULT '',
    "sender_connection_id" UUID,
    "list_id" UUID,
    "agent_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "content" JSONB NOT NULL,
    "content_revision" INTEGER NOT NULL DEFAULT 0,
    "scheduled_for" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "resend_of_id" UUID,
    "resend_new_people" BOOLEAN NOT NULL DEFAULT false,
    "resend_unopened" BOOLEAN NOT NULL DEFAULT false,
    "audience_state" TEXT NOT NULL DEFAULT 'none',
    "audience_progress" JSONB,
    "send_context" JSONB,
    "paused_until" TIMESTAMP(3),
    "pause_reason" TEXT,
    "follow_up_cursor_at" TIMESTAMP(3),
    "created_by_user_id" UUID,
    "sent_by_user_id" UUID,
    "recipient_count" INTEGER NOT NULL DEFAULT 0,
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "bounced_count" INTEGER NOT NULL DEFAULT 0,
    "opened_count" INTEGER NOT NULL DEFAULT 0,
    "clicked_count" INTEGER NOT NULL DEFAULT 0,
    "unsubscribed_list_count" INTEGER NOT NULL DEFAULT 0,
    "unsubscribed_all_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "newsletter_campaigns_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "newsletter_recipients" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "authority_id" UUID NOT NULL,
    "provider_record_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'pending',
    "claimed_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "message_id" TEXT,
    "bounce" TEXT,
    "failure" TEXT,
    "open_count" INTEGER NOT NULL DEFAULT 0,
    "first_opened_at" TIMESTAMP(3),
    "last_opened_at" TIMESTAMP(3),
    "click_count" INTEGER NOT NULL DEFAULT 0,
    "first_clicked_at" TIMESTAMP(3),
    "last_clicked_at" TIMESTAMP(3),
    "unsubscribed_at" TIMESTAMP(3),
    "unsubscribe_scope" TEXT,
    "unsubscribe_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_recipients_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "newsletter_events" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "link_index" INTEGER,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "newsletter_suppressions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "list_id" UUID,
    "reason" TEXT,
    "campaign_id" UUID,
    "authority_id" UUID,
    "provider_record_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_suppressions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "newsletter_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "newsletter_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "newsletter_settings" (
    "team_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "default_agent_id" UUID,
    "pictures_space_id" UUID,
    "pictures_folder_page_id" UUID,
    "postal_address" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "newsletter_settings_pkey" PRIMARY KEY ("team_id")
);

CREATE TABLE "newsletter_list_agents" (
    "list_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_list_agents_pkey" PRIMARY KEY ("list_id")
);

CREATE TABLE "newsletter_assets" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "attachment_id" UUID NOT NULL,
    "mime" TEXT NOT NULL,
    "source_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_assets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "newsletter_campaigns_organization_id_team_id_status_created_idx" ON "newsletter_campaigns"("organization_id", "team_id", "status", "created_at");

CREATE INDEX "newsletter_campaigns_status_scheduled_for_idx" ON "newsletter_campaigns"("status", "scheduled_for");

CREATE INDEX "newsletter_campaigns_resend_of_id_idx" ON "newsletter_campaigns"("resend_of_id");

CREATE UNIQUE INDEX "newsletter_recipients_message_id_key" ON "newsletter_recipients"("message_id");

CREATE INDEX "newsletter_recipients_campaign_id_state_id_idx" ON "newsletter_recipients"("campaign_id", "state", "id");

CREATE INDEX "newsletter_recipients_team_id_authority_id_provider_record__idx" ON "newsletter_recipients"("team_id", "authority_id", "provider_record_id");

CREATE UNIQUE INDEX "newsletter_recipients_campaign_id_email_key" ON "newsletter_recipients"("campaign_id", "email");

CREATE INDEX "newsletter_events_campaign_id_kind_occurred_at_idx" ON "newsletter_events"("campaign_id", "kind", "occurred_at");

CREATE INDEX "newsletter_events_recipient_id_kind_occurred_at_idx" ON "newsletter_events"("recipient_id", "kind", "occurred_at");

CREATE INDEX "newsletter_suppressions_team_id_authority_id_provider_recor_idx" ON "newsletter_suppressions"("team_id", "authority_id", "provider_record_id");

CREATE UNIQUE INDEX "newsletter_suppressions_team_id_email_kind_scope_key_key" ON "newsletter_suppressions"("team_id", "email", "kind", "scope_key");

CREATE INDEX "newsletter_templates_organization_id_team_id_created_at_idx" ON "newsletter_templates"("organization_id", "team_id", "created_at");

CREATE INDEX "newsletter_list_agents_team_id_idx" ON "newsletter_list_agents"("team_id");

CREATE UNIQUE INDEX "newsletter_assets_team_id_source_key_key" ON "newsletter_assets"("team_id", "source_key");

ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "comms_contact_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_sender_connection_id_fkey" FOREIGN KEY ("sender_connection_id") REFERENCES "mailbox_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_resend_of_id_fkey" FOREIGN KEY ("resend_of_id") REFERENCES "newsletter_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "newsletter_recipients" ADD CONSTRAINT "newsletter_recipients_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "newsletter_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_events" ADD CONSTRAINT "newsletter_events_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "newsletter_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_events" ADD CONSTRAINT "newsletter_events_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "newsletter_recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_suppressions" ADD CONSTRAINT "newsletter_suppressions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_suppressions" ADD CONSTRAINT "newsletter_suppressions_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_suppressions" ADD CONSTRAINT "newsletter_suppressions_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "comms_contact_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_templates" ADD CONSTRAINT "newsletter_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_templates" ADD CONSTRAINT "newsletter_templates_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_settings" ADD CONSTRAINT "newsletter_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_settings" ADD CONSTRAINT "newsletter_settings_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_settings" ADD CONSTRAINT "newsletter_settings_default_agent_id_fkey" FOREIGN KEY ("default_agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "newsletter_list_agents" ADD CONSTRAINT "newsletter_list_agents_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "comms_contact_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_list_agents" ADD CONSTRAINT "newsletter_list_agents_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_assets" ADD CONSTRAINT "newsletter_assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "newsletter_assets" ADD CONSTRAINT "newsletter_assets_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The closed vocabularies the code writes; a new word is a new migration.
ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_status_check"
  CHECK ("status" IN ('draft', 'scheduled', 'sending', 'sent'));
ALTER TABLE "newsletter_campaigns" ADD CONSTRAINT "newsletter_campaigns_audience_state_check"
  CHECK ("audience_state" IN ('none', 'resolving', 'ready'));
ALTER TABLE "newsletter_recipients" ADD CONSTRAINT "newsletter_recipients_state_check"
  CHECK ("state" IN ('pending', 'sending', 'sent', 'failed', 'bounced'));
ALTER TABLE "newsletter_recipients" ADD CONSTRAINT "newsletter_recipients_bounce_check"
  CHECK ("bounce" IS NULL OR "bounce" IN ('hard', 'soft'));
ALTER TABLE "newsletter_recipients" ADD CONSTRAINT "newsletter_recipients_unsubscribe_scope_check"
  CHECK ("unsubscribe_scope" IS NULL OR "unsubscribe_scope" IN ('list', 'all'));
ALTER TABLE "newsletter_events" ADD CONSTRAINT "newsletter_events_kind_check"
  CHECK ("kind" IN ('open', 'click'));
ALTER TABLE "newsletter_suppressions" ADD CONSTRAINT "newsletter_suppressions_kind_check"
  CHECK ("kind" IN ('unsubscribed', 'bounced'));
