-- A public form can record roughly where each row came from: city, region and country, never the address itself.
-- Off by default, so no form starts recording by being upgraded.
ALTER TABLE contact_forms ADD COLUMN record_location boolean NOT NULL DEFAULT false;
ALTER TABLE newsletter_signup_forms ADD COLUMN record_location boolean NOT NULL DEFAULT false;
ALTER TABLE contact_form_submissions ADD COLUMN location jsonb;
ALTER TABLE newsletter_signups ADD COLUMN location jsonb;

-- What the sweep reads to clear a signup's location after a year; a submission is deleted whole by then.
CREATE INDEX newsletter_signups_located_idx ON newsletter_signups (created_at) WHERE location IS NOT NULL;
