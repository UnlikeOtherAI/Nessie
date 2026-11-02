-- Newsletter signup forms: a form a team puts on its site or shares as a
-- link, and the people who filled it — staged until they confirm their
-- address and a person of the team writes the CRM record, as an import row
-- is (docs/standards/newsletter.md → "Signup forms").

CREATE TABLE "newsletter_signup_forms" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "list_id" UUID,
    "sender_connection_id" UUID,
    "language" TEXT NOT NULL DEFAULT 'en-GB',
    "title" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "button_label" TEXT NOT NULL DEFAULT '',
    "style" TEXT NOT NULL DEFAULT 'classic',
    "fields" JSONB NOT NULL,
    "success_message" TEXT NOT NULL DEFAULT '',
    "redirect_url" TEXT,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "newsletter_signup_forms_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "newsletter_signup_forms" ADD CONSTRAINT "newsletter_signup_forms_style_check"
  CHECK ("style" IN ('classic', 'horizontal', 'unstyled'));

CREATE INDEX "newsletter_signup_forms_organization_id_team_id_created_at_idx"
    ON "newsletter_signup_forms"("organization_id", "team_id", "created_at");

ALTER TABLE "newsletter_signup_forms"
    ADD CONSTRAINT "newsletter_signup_forms_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_signup_forms"
    ADD CONSTRAINT "newsletter_signup_forms_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_signup_forms"
    ADD CONSTRAINT "newsletter_signup_forms_list_id_fkey"
    FOREIGN KEY ("list_id") REFERENCES "comms_contact_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "newsletter_signup_forms"
    ADD CONSTRAINT "newsletter_signup_forms_sender_connection_id_fkey"
    FOREIGN KEY ("sender_connection_id") REFERENCES "mailbox_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "newsletter_signups" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "values" JSONB,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "source" TEXT NOT NULL DEFAULT 'embed',
    "page_origin" TEXT,
    "claimed_at" TIMESTAMP(3),
    "confirmation_sent_at" TIMESTAMP(3),
    "confirmation_count" INTEGER NOT NULL DEFAULT 0,
    "confirmed_at" TIMESTAMP(3),
    "added_at" TIMESTAMP(3),
    "added_by_user_id" UUID,
    "authority_id" UUID,
    "provider_record_id" TEXT,
    "blocked_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "newsletter_signups_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "newsletter_signups" ADD CONSTRAINT "newsletter_signups_state_check"
  CHECK ("state" IN ('pending', 'confirmed', 'added', 'blocked', 'expired'));
ALTER TABLE "newsletter_signups" ADD CONSTRAINT "newsletter_signups_source_check"
  CHECK ("source" IN ('embed', 'hosted'));

CREATE UNIQUE INDEX "newsletter_signups_form_id_email_key" ON "newsletter_signups"("form_id", "email");
CREATE INDEX "newsletter_signups_organization_id_team_id_state_created_at_idx"
    ON "newsletter_signups"("organization_id", "team_id", "state", "created_at");
CREATE INDEX "newsletter_signups_form_id_state_created_at_idx" ON "newsletter_signups"("form_id", "state", "created_at");
CREATE INDEX "newsletter_signups_team_id_email_idx" ON "newsletter_signups"("team_id", "email");
CREATE INDEX "newsletter_signups_state_created_at_idx" ON "newsletter_signups"("state", "created_at");

ALTER TABLE "newsletter_signups"
    ADD CONSTRAINT "newsletter_signups_form_id_fkey"
    FOREIGN KEY ("form_id") REFERENCES "newsletter_signup_forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_signups"
    ADD CONSTRAINT "newsletter_signups_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "newsletter_signups"
    ADD CONSTRAINT "newsletter_signups_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
