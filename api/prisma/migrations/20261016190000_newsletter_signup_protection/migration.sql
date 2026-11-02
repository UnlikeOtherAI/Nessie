-- Keeping public forms clean (docs/standards/newsletter.md → "Signup forms" →
-- "Keeping the forms clean"): the proof-of-work challenges a submit spent, so
-- none is spent twice; a form's switch for the team's managed challenge; the
-- team's provider and site key, with its secret sealed in the secret store;
-- and the signals a signup's row carries for the person reading the list.

CREATE TABLE "public_form_challenges" (
    "signature" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "public_form_challenges_pkey" PRIMARY KEY ("signature")
);

CREATE INDEX "public_form_challenges_expires_at_idx" ON "public_form_challenges"("expires_at");

ALTER TABLE "newsletter_signup_forms" ADD COLUMN "challenge" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "newsletter_signups" ADD COLUMN "flags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "newsletter_settings" ADD COLUMN "challenge_provider" TEXT;
ALTER TABLE "newsletter_settings" ADD COLUMN "challenge_site_key" TEXT;
ALTER TABLE "newsletter_settings" ADD COLUMN "challenge_secret_ref" TEXT;
ALTER TABLE "newsletter_settings" ADD CONSTRAINT "newsletter_settings_challenge_provider_check"
  CHECK ("challenge_provider" IS NULL OR "challenge_provider" IN ('turnstile', 'hcaptcha'));
