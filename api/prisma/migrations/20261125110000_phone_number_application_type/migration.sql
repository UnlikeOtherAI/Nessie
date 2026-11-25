ALTER TABLE sms_applications ADD COLUMN number_type TEXT NOT NULL DEFAULT 'mobile'
  CHECK (number_type IN ('mobile', 'local', 'national', 'toll-free'));
CREATE UNIQUE INDEX sms_applications_open_business_country_type_key
  ON sms_applications (business_id, country, number_type) WHERE status <> 'cancelled';
DROP INDEX sms_applications_open_business_country_key;
ALTER TABLE sms_numbers ADD COLUMN sms_capable BOOLEAN NOT NULL DEFAULT true;
