-- Same width as EMBEDDING_DIMENSIONS; width migrations must change this projection too.
ALTER TABLE email_messages
 ADD COLUMN folder text NOT NULL DEFAULT 'inbox',
 ADD COLUMN spam_reason text,
 ADD COLUMN spam_placed_at timestamp(3),
 ADD COLUMN spam_expires_at timestamp(3),
 ADD COLUMN processing_version integer NOT NULL DEFAULT 0,
 ADD COLUMN deleted_at timestamp(3);
UPDATE email_messages SET folder = 'sent' WHERE direction = 'outbound';
CREATE INDEX email_messages_folder_spam_expires_at_idx ON email_messages(folder, spam_expires_at);
CREATE TABLE email_message_processing (
 message_id uuid PRIMARY KEY REFERENCES email_messages(id) ON DELETE CASCADE,
 version integer NOT NULL DEFAULT 0,
 extracted_text text, extraction_version text, source_hash text,
 embedding vector(1024), embedding_model text,
 index_state text NOT NULL DEFAULT 'pending', index_attempts integer NOT NULL DEFAULT 0,
 admission_state text NOT NULL DEFAULT 'pending', admission_attempts integer NOT NULL DEFAULT 0,
 admission_decision jsonb, lease_token uuid, lease_until timestamp(3),
 next_attempt_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, last_error text
);
CREATE INDEX email_message_processing_next_attempt_at_lease_until_idx
 ON email_message_processing(next_attempt_at, lease_until);
CREATE TABLE email_trusted_senders (
 mailbox_id uuid NOT NULL REFERENCES agent_mailboxes(id) ON DELETE CASCADE,
 address text NOT NULL, created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(mailbox_id,address)
);
