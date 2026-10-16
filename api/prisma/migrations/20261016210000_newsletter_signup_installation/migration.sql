-- Where a signup form is live (docs/standards/newsletter.md → "Signup forms" →
-- "Where a form is live"): when its snippet was first and last seen on a real
-- page, up to twenty origins newest first, and whether the team lists the
-- installed form under Clients › Channels.

ALTER TABLE "newsletter_signup_forms" ADD COLUMN "installed_first_seen_at" TIMESTAMP(3);
ALTER TABLE "newsletter_signup_forms" ADD COLUMN "installed_last_seen_at" TIMESTAMP(3);
ALTER TABLE "newsletter_signup_forms" ADD COLUMN "installed_origins" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "newsletter_signup_forms" ADD COLUMN "channel" BOOLEAN NOT NULL DEFAULT false;
