-- Additive enum values for Channels › Inbox full personal-access MCP parity,
-- Microsoft 365 Graph Mail support, and held IMAP/SMTP Undo Send states.
-- Kept in its own migration so PostgreSQL commits new enum values before any
-- table index or query references them.
ALTER TYPE "AgentAccessScope" ADD VALUE IF NOT EXISTS 'mail_write';
ALTER TYPE "AgentAccessScope" ADD VALUE IF NOT EXISTS 'mail_send';
ALTER TYPE "AgentAccessScope" ADD VALUE IF NOT EXISTS 'channels_read';
ALTER TYPE "AgentAccessScope" ADD VALUE IF NOT EXISTS 'channels_write';

ALTER TYPE "AgentMailboxSource" ADD VALUE IF NOT EXISTS 'microsoft';

ALTER TYPE "MailboxSendActionState" ADD VALUE IF NOT EXISTS 'held';
ALTER TYPE "MailboxSendActionState" ADD VALUE IF NOT EXISTS 'cancelled';
