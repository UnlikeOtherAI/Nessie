-- Contact forms (docs/standards/contact-forms.md): a form a team puts on its
-- site or shares as a link so people can write to it, and the submissions it
-- keeps. Writing in is not agreeing to marketing, so the list a contact form
-- fills requires consent: a campaign to it reaches only people whose
-- marketing consent is confirmed.

ALTER TABLE "comms_contact_lists" ADD COLUMN "consent_required" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "contact_forms" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "list_id" UUID,
    "notify_connection_id" UUID,
    "language" TEXT NOT NULL DEFAULT 'en-GB',
    "title" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "button_label" TEXT NOT NULL DEFAULT '',
    "style" TEXT NOT NULL DEFAULT 'classic',
    "fields" JSONB NOT NULL,
    "success_message" TEXT NOT NULL DEFAULT '',
    "redirect_url" TEXT,
    "challenge" BOOLEAN NOT NULL DEFAULT false,
    "channel" BOOLEAN NOT NULL DEFAULT true,
    "installed_first_seen_at" TIMESTAMP(3),
    "installed_last_seen_at" TIMESTAMP(3),
    "installed_origins" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "contact_forms_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "contact_forms" ADD CONSTRAINT "contact_forms_style_check"
  CHECK ("style" IN ('classic', 'horizontal', 'unstyled'));

CREATE INDEX "contact_forms_organization_id_team_id_created_at_idx"
    ON "contact_forms"("organization_id", "team_id", "created_at");

ALTER TABLE "contact_forms"
    ADD CONSTRAINT "contact_forms_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "contact_forms"
    ADD CONSTRAINT "contact_forms_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "contact_forms"
    ADD CONSTRAINT "contact_forms_list_id_fkey"
    FOREIGN KEY ("list_id") REFERENCES "comms_contact_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "contact_forms"
    ADD CONSTRAINT "contact_forms_notify_connection_id_fkey"
    FOREIGN KEY ("notify_connection_id") REFERENCES "mailbox_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "contact_form_submissions" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "values" JSONB NOT NULL,
    "marketing" TEXT NOT NULL DEFAULT 'none',
    "source" TEXT NOT NULL DEFAULT 'embed',
    "page_origin" TEXT,
    "flags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "read_at" TIMESTAMP(3),
    "read_by_user_id" UUID,
    "authority_id" UUID,
    "provider_record_id" TEXT,
    "record_settled_at" TIMESTAMP(3),
    "record_blocked_code" TEXT,
    "notify_claimed_at" TIMESTAMP(3),
    "notified_at" TIMESTAMP(3),
    "notify_skipped" TEXT,
    "marketing_claimed_at" TIMESTAMP(3),
    "marketing_sent_at" TIMESTAMP(3),
    "marketing_confirmed_at" TIMESTAMP(3),
    "marketing_skipped" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "contact_form_submissions_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "contact_form_submissions" ADD CONSTRAINT "contact_form_submissions_marketing_check"
  CHECK ("marketing" IN ('none', 'pending', 'confirmed', 'lapsed'));
ALTER TABLE "contact_form_submissions" ADD CONSTRAINT "contact_form_submissions_source_check"
  CHECK ("source" IN ('embed', 'page', 'api'));

CREATE INDEX "contact_form_submissions_form_id_created_at_idx"
    ON "contact_form_submissions"("form_id", "created_at");
CREATE INDEX "contact_form_submissions_team_id_email_idx" ON "contact_form_submissions"("team_id", "email");
CREATE INDEX "contact_form_submissions_marketing_created_at_idx"
    ON "contact_form_submissions"("marketing", "created_at");
CREATE INDEX "contact_form_submissions_created_at_idx" ON "contact_form_submissions"("created_at");

ALTER TABLE "contact_form_submissions"
    ADD CONSTRAINT "contact_form_submissions_form_id_fkey"
    FOREIGN KEY ("form_id") REFERENCES "contact_forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "contact_form_submissions"
    ADD CONSTRAINT "contact_form_submissions_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "contact_form_submissions"
    ADD CONSTRAINT "contact_form_submissions_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
