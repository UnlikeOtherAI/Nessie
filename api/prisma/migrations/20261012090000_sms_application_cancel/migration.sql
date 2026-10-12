-- An application can be cancelled and the business can apply again for the same country.
-- Only one open (not cancelled) application per business and country remains allowed.
ALTER TABLE "sms_applications" ADD COLUMN "cancelled_at" TIMESTAMP(3);
DROP INDEX "sms_applications_business_id_country_key";
CREATE INDEX "sms_applications_business_id_country_idx" ON "sms_applications"("business_id", "country");
CREATE UNIQUE INDEX "sms_applications_open_business_country_key" ON "sms_applications"("business_id", "country")
  WHERE "status" <> 'cancelled';
