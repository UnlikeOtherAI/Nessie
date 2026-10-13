ALTER TABLE email_message_processing ADD COLUMN authorization_hash text, ADD COLUMN authorization_origin jsonb;
-- Existing receipt verdicts are structural transport facts, not interpreted message content.
UPDATE email_messages SET folder = 'spam', spam_placed_at = CURRENT_TIMESTAMP,
 spam_expires_at = CURRENT_TIMESTAMP + interval '7 days', spam_reason = 'legacy_provider_verdict'
WHERE direction = 'inbound' AND folder = 'inbox' AND (
 lower(auth_results->>'spam') IN ('fail','failed','softfail','error','processing_failed') OR
 lower(auth_results->>'virus') IN ('fail','failed','softfail','error','processing_failed') OR
 lower(auth_results->>'dmarc') IN ('fail','failed','softfail','error','processing_failed') OR
 lower(auth_results->>'dkim') IN ('fail','failed','softfail','error','processing_failed') OR
 lower(auth_results->>'spf') IN ('fail','failed','softfail','error','processing_failed'));
