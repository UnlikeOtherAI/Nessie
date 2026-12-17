CREATE TABLE "untrusted_input_evidence" (
  "delivery_id" UUID PRIMARY KEY REFERENCES "agent_trigger_deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "body" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL
);
