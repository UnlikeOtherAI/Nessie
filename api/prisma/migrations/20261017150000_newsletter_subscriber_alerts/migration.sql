-- Team-scoped, per-member subscriber alert choices and durable deliveries.

CREATE TABLE "newsletter_subscriber_alert_preferences" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "agent_id" UUID,
  "channel" TEXT NOT NULL DEFAULT 'off',
  "cadence" TEXT NOT NULL DEFAULT 'immediate',
  "timezone" TEXT NOT NULL DEFAULT 'Europe/London',
  "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "digest_through" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "next_digest_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "newsletter_subscriber_alert_preferences_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "newsletter_subscriber_alert_preferences_channel_check"
    CHECK ("channel" IN ('off', 'notification', 'email')),
  CONSTRAINT "newsletter_subscriber_alert_preferences_cadence_check"
    CHECK ("cadence" IN ('immediate', 'daily', 'weekly'))
);
CREATE UNIQUE INDEX "newsletter_subscriber_alert_preferences_team_id_user_id_key"
  ON "newsletter_subscriber_alert_preferences"("team_id", "user_id");
CREATE INDEX "newsletter_subscriber_alert_preferences_channel_cadence_next_digest_at_idx"
  ON "newsletter_subscriber_alert_preferences"("channel", "cadence", "next_digest_at");
ALTER TABLE "newsletter_subscriber_alert_preferences" ADD CONSTRAINT "newsletter_subscriber_alert_preferences_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_subscriber_alert_preferences" ADD CONSTRAINT "newsletter_subscriber_alert_preferences_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_subscriber_alert_preferences" ADD CONSTRAINT "newsletter_subscriber_alert_preferences_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "newsletter_subscriber_events" (
  "id" UUID NOT NULL,
  "signup_id" UUID,
  "contact_submission_id" UUID,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "materialized_at" TIMESTAMP(3),
  CONSTRAINT "newsletter_subscriber_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "newsletter_subscriber_events_source_check"
    CHECK (("signup_id" IS NOT NULL) <> ("contact_submission_id" IS NOT NULL))
);
CREATE UNIQUE INDEX "newsletter_subscriber_events_signup_id_key"
  ON "newsletter_subscriber_events"("signup_id");
CREATE UNIQUE INDEX "newsletter_subscriber_events_contact_submission_id_key"
  ON "newsletter_subscriber_events"("contact_submission_id");
CREATE INDEX "newsletter_subscriber_events_team_id_created_at_idx"
  ON "newsletter_subscriber_events"("team_id", "created_at");
CREATE INDEX "newsletter_subscriber_events_materialized_at_created_at_idx"
  ON "newsletter_subscriber_events"("materialized_at", "created_at");
ALTER TABLE "newsletter_subscriber_events" ADD CONSTRAINT "newsletter_subscriber_events_signup_id_fkey"
  FOREIGN KEY ("signup_id") REFERENCES "newsletter_signups"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_subscriber_events" ADD CONSTRAINT "newsletter_subscriber_events_contact_submission_id_fkey"
  FOREIGN KEY ("contact_submission_id") REFERENCES "contact_form_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_subscriber_events" ADD CONSTRAINT "newsletter_subscriber_events_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_subscriber_events" ADD CONSTRAINT "newsletter_subscriber_events_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "newsletter_subscriber_alert_deliveries" (
  "id" UUID NOT NULL,
  "preference_id" UUID NOT NULL,
  "event_id" UUID,
  "cadence" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "due_at" TIMESTAMP(3) NOT NULL,
  "window_end" TIMESTAMP(3),
  "count" INTEGER NOT NULL,
  "latest_event_id" UUID NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'pending',
  "claimed_at" TIMESTAMP(3),
  "delivered_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "newsletter_subscriber_alert_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "newsletter_subscriber_alert_deliveries_state_check"
    CHECK ("state" IN ('pending', 'sending', 'sent', 'unknown', 'skipped')),
  CONSTRAINT "newsletter_subscriber_alert_deliveries_cadence_check"
    CHECK ("cadence" IN ('immediate', 'daily', 'weekly')),
  CONSTRAINT "newsletter_subscriber_alert_deliveries_channel_check"
    CHECK ("channel" IN ('notification', 'email'))
);
CREATE UNIQUE INDEX "newsletter_subscriber_alert_deliveries_preference_id_event_id_key"
  ON "newsletter_subscriber_alert_deliveries"("preference_id", "event_id");
CREATE UNIQUE INDEX "newsletter_subscriber_alert_deliveries_preference_id_window_end_key"
  ON "newsletter_subscriber_alert_deliveries"("preference_id", "window_end");
CREATE INDEX "newsletter_subscriber_alert_deliveries_state_due_at_idx"
  ON "newsletter_subscriber_alert_deliveries"("state", "due_at");
ALTER TABLE "newsletter_subscriber_alert_deliveries" ADD CONSTRAINT "newsletter_subscriber_alert_deliveries_preference_id_fkey"
  FOREIGN KEY ("preference_id") REFERENCES "newsletter_subscriber_alert_preferences"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_subscriber_alert_deliveries" ADD CONSTRAINT "newsletter_subscriber_alert_deliveries_event_id_fkey"
  FOREIGN KEY ("event_id") REFERENCES "newsletter_subscriber_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "contact_form_submissions" ADD COLUMN "subscriber_list_joined_at" TIMESTAMP(3);
