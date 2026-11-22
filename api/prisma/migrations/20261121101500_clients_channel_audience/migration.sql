ALTER TABLE "comms_endpoints"
ADD COLUMN "grant_required" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "mailbox_connections"
ADD COLUMN "clients_only" BOOLEAN NOT NULL DEFAULT false;
