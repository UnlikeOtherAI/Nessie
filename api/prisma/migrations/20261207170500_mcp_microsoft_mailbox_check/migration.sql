-- Allow Microsoft 365 CommsConnection mailbox grants alongside Gmail and IMAP/SMTP.
ALTER TABLE "agent_authorization_mailboxes"
  DROP CONSTRAINT IF EXISTS "agent_authorization_mailboxes_source_check",
  ADD CONSTRAINT "agent_authorization_mailboxes_source_check" CHECK (
    ("source" = 'mailbox' AND "mailbox_connection_id" IS NOT NULL AND "comms_connection_id" IS NULL)
    OR ("source" IN ('gmail', 'microsoft') AND "comms_connection_id" IS NOT NULL AND "mailbox_connection_id" IS NULL
        AND "provider_account_id" IS NOT NULL AND "owner_user_id" IS NOT NULL)
  );

ALTER TABLE "agent_access_credential_mailboxes"
  DROP CONSTRAINT IF EXISTS "agent_access_credential_mailboxes_source_check",
  ADD CONSTRAINT "agent_access_credential_mailboxes_source_check" CHECK (
    ("source" = 'mailbox' AND "mailbox_connection_id" IS NOT NULL AND "comms_connection_id" IS NULL)
    OR ("source" IN ('gmail', 'microsoft') AND "comms_connection_id" IS NOT NULL AND "mailbox_connection_id" IS NULL
        AND "provider_account_id" IS NOT NULL AND "owner_user_id" IS NOT NULL)
  );
