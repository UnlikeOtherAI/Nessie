-- Read-only MCP access to mailboxes a person selects for one program
-- (docs/plans/2026-11-23-mailbox-mcp.md). Purely additive: existing requests
-- and credentials keep their exact scope arrays, and no grant is backfilled,
-- so every existing program starts with zero selected mailboxes.
ALTER TYPE "AgentAccessScope" ADD VALUE 'mail_read';

CREATE TYPE "AgentMailboxSource" AS ENUM ('gmail', 'mailbox');

CREATE TABLE "agent_authorization_mailboxes" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "source" "AgentMailboxSource" NOT NULL,
    "mailbox_connection_id" UUID,
    "comms_connection_id" UUID,
    "owner_user_id" UUID,
    "source_revision" INTEGER NOT NULL,
    "provider_account_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_authorization_mailboxes_pkey" PRIMARY KEY ("id"),
    -- One typed source per row, and a Gmail source always carries its Google subject.
    CONSTRAINT "agent_authorization_mailboxes_source_check" CHECK (
        ("source" = 'mailbox' AND "mailbox_connection_id" IS NOT NULL AND "comms_connection_id" IS NULL)
        OR ("source" = 'gmail' AND "comms_connection_id" IS NOT NULL AND "mailbox_connection_id" IS NULL
            AND "provider_account_id" IS NOT NULL AND "owner_user_id" IS NOT NULL)
    )
);

CREATE TABLE "agent_access_credential_mailboxes" (
    "id" UUID NOT NULL,
    "credential_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "source" "AgentMailboxSource" NOT NULL,
    "mailbox_connection_id" UUID,
    "comms_connection_id" UUID,
    "owner_user_id" UUID,
    "source_revision" INTEGER NOT NULL,
    "provider_account_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_access_credential_mailboxes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_access_credential_mailboxes_source_check" CHECK (
        ("source" = 'mailbox' AND "mailbox_connection_id" IS NOT NULL AND "comms_connection_id" IS NULL)
        OR ("source" = 'gmail' AND "comms_connection_id" IS NOT NULL AND "mailbox_connection_id" IS NULL
            AND "provider_account_id" IS NOT NULL AND "owner_user_id" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "agent_auth_mailboxes_request_team_mailbox_key"
    ON "agent_authorization_mailboxes"("request_id", "team_id", "mailbox_connection_id");
CREATE UNIQUE INDEX "agent_auth_mailboxes_request_team_comms_key"
    ON "agent_authorization_mailboxes"("request_id", "team_id", "comms_connection_id");
CREATE INDEX "agent_auth_mailboxes_mailbox_idx"
    ON "agent_authorization_mailboxes"("mailbox_connection_id");
CREATE INDEX "agent_auth_mailboxes_comms_idx"
    ON "agent_authorization_mailboxes"("comms_connection_id");

CREATE UNIQUE INDEX "agent_cred_mailboxes_cred_team_mailbox_key"
    ON "agent_access_credential_mailboxes"("credential_id", "team_id", "mailbox_connection_id");
CREATE UNIQUE INDEX "agent_cred_mailboxes_cred_team_comms_key"
    ON "agent_access_credential_mailboxes"("credential_id", "team_id", "comms_connection_id");
CREATE INDEX "agent_cred_mailboxes_mailbox_idx"
    ON "agent_access_credential_mailboxes"("mailbox_connection_id");
CREATE INDEX "agent_cred_mailboxes_comms_idx"
    ON "agent_access_credential_mailboxes"("comms_connection_id");

ALTER TABLE "agent_authorization_mailboxes" ADD CONSTRAINT "agent_authorization_mailboxes_request_id_fkey"
    FOREIGN KEY ("request_id") REFERENCES "agent_authorization_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_authorization_mailboxes" ADD CONSTRAINT "agent_authorization_mailboxes_mailbox_connection_id_fkey"
    FOREIGN KEY ("mailbox_connection_id") REFERENCES "mailbox_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_authorization_mailboxes" ADD CONSTRAINT "agent_authorization_mailboxes_comms_connection_id_fkey"
    FOREIGN KEY ("comms_connection_id") REFERENCES "comms_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "agent_access_credential_mailboxes" ADD CONSTRAINT "agent_access_credential_mailboxes_credential_id_fkey"
    FOREIGN KEY ("credential_id") REFERENCES "agent_access_credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_access_credential_mailboxes" ADD CONSTRAINT "agent_access_credential_mailboxes_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_access_credential_mailboxes" ADD CONSTRAINT "agent_access_credential_mailboxes_mailbox_connection_id_fkey"
    FOREIGN KEY ("mailbox_connection_id") REFERENCES "mailbox_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_access_credential_mailboxes" ADD CONSTRAINT "agent_access_credential_mailboxes_comms_connection_id_fkey"
    FOREIGN KEY ("comms_connection_id") REFERENCES "comms_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
