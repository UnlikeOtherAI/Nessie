-- A definitely refused acquisition is not a live number and does not reserve stock forever.
DROP INDEX sms_numbers_live;
CREATE UNIQUE INDEX sms_numbers_live ON sms_numbers(account_sid, number)
  WHERE status NOT IN ('released', 'unacquired');
CREATE TABLE "sms_addresses" (
  "id" UUID NOT NULL,
  "business_id" UUID NOT NULL,
  "account_sid" TEXT NOT NULL,
  "provider_sid" TEXT,
  "operation_id" UUID NOT NULL,
  "details" JSONB NOT NULL,
  "country" CHAR(2) NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'dispatching',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sms_addresses_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sms_addresses_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "sms_businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sms_addresses_country_check" CHECK ("country" ~ '^[A-Z]{2}$')
);
CREATE UNIQUE INDEX "sms_addresses_provider_sid_key" ON "sms_addresses"("provider_sid");
CREATE UNIQUE INDEX "sms_addresses_operation_id_key" ON "sms_addresses"("operation_id");
CREATE INDEX "sms_addresses_business_id_country_state_idx" ON "sms_addresses"("business_id", "country", "state");
