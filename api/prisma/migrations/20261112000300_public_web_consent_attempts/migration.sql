ALTER TABLE newsletter_signups ADD COLUMN current_attempt_id UUID;
CREATE TABLE newsletter_signup_attempts (
 id UUID PRIMARY KEY, signup_id UUID NOT NULL REFERENCES newsletter_signups(id) ON DELETE CASCADE,
 list_id UUID, fields JSONB NOT NULL, evidence JSONB NOT NULL,
 created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX newsletter_signup_attempts_signup_id_idx ON newsletter_signup_attempts(signup_id);
-- Existing attempts remain unassigned: current settings cannot establish past consent.
