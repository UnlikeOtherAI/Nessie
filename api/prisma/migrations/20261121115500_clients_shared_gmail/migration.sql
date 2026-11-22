ALTER TABLE "comms_endpoints"
    ADD COLUMN "gmail_connection_id" UUID,
    ADD COLUMN "gmail_provider_account_id" TEXT,
    ADD CONSTRAINT "comms_endpoints_gmail_connection_id_fkey"
        FOREIGN KEY ("gmail_connection_id") REFERENCES "comms_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "comms_endpoints_gmail_source_check" CHECK (
        "gmail_connection_id" IS NULL OR ("provider" = 'email' AND "mailbox_connection_id" IS NULL AND "gmail_provider_account_id" IS NOT NULL)
    );

CREATE UNIQUE INDEX "comms_endpoints_gmail_connection_id_key" ON "comms_endpoints" ("gmail_connection_id");
