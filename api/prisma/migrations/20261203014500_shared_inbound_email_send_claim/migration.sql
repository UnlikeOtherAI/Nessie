CREATE TABLE "inbound_email_send_claims" (
  "key" TEXT NOT NULL,
  "organization_id" UUID NOT NULL,
  "source" TEXT NOT NULL,
  "request_id" UUID NOT NULL,
  "connection_id" UUID,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "inbound_email_send_claims_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "inbound_email_send_claims_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "inbound_email_send_claims_source_check" CHECK (
    ("source" = 'clients' AND "connection_id" IS NULL)
    OR ("source" IN ('mailbox', 'gmail') AND "connection_id" IS NOT NULL)
  )
);
CREATE INDEX "inbound_email_send_claims_organization_id_idx" ON "inbound_email_send_claims" ("organization_id");
