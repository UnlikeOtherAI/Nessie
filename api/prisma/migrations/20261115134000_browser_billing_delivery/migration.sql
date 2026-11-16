ALTER TABLE cloud_browsers
 ADD COLUMN billing_reservation_id TEXT,
 ADD COLUMN billing_state VARCHAR(32),
 ADD COLUMN billing_payer_user_id UUID,
 ADD COLUMN billing_team_id UUID,
 ADD COLUMN billing_run_id UUID,
 ADD COLUMN provider_create_started_at TIMESTAMP(3),
 ADD COLUMN billing_error TEXT,
 ADD COLUMN provider_no_session_proof VARCHAR(32),
 ADD COLUMN provider_rejection_status INTEGER;
ALTER TABLE cloud_browsers ADD CONSTRAINT cloud_browser_no_session_proof CHECK (
 (provider_no_session_proof IS NULL AND provider_rejection_status IS NULL)
 OR (provider_no_session_proof IS NOT NULL AND provider_no_session_proof = 'no_provider_dispatch' AND provider_rejection_status IS NULL)
 OR (provider_no_session_proof IS NOT NULL AND provider_no_session_proof = 'provider_rejected' AND provider_rejection_status IS NOT NULL AND provider_rejection_status IN (400,401,403,404,422,429)));
ALTER TABLE cloud_browsers ADD CONSTRAINT cloud_browser_billing_delivery_shape CHECK (
 (billing_state IS NULL AND billing_payer_user_id IS NULL AND billing_team_id IS NULL)
 OR (billing_state IS NOT NULL AND billing_state IN ('pending','reserved','settled','released','reconciliation')
   AND billing_payer_user_id IS NOT NULL AND billing_team_id IS NOT NULL));
CREATE INDEX cloud_browser_unsettled_usage ON cloud_browsers(billing_state, expires_at)
 WHERE billing_state IN ('pending','reserved','reconciliation');
CREATE FUNCTION guard_cloud_browser_billing_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.billing_state IS NOT NULL AND (
   NEW.billing_state IS NULL OR NEW.billing_payer_user_id IS DISTINCT FROM OLD.billing_payer_user_id
   OR NEW.billing_team_id IS DISTINCT FROM OLD.billing_team_id
   OR NEW.billing_run_id IS DISTINCT FROM OLD.billing_run_id
   OR (OLD.provider_create_started_at IS NOT NULL AND NEW.provider_create_started_at IS DISTINCT FROM OLD.provider_create_started_at)
   OR (OLD.provider_no_session_proof IS NOT NULL AND (NEW.provider_no_session_proof IS DISTINCT FROM OLD.provider_no_session_proof
     OR NEW.provider_rejection_status IS DISTINCT FROM OLD.provider_rejection_status))
   OR (OLD.billing_reservation_id IS NOT NULL AND NEW.billing_reservation_id IS DISTINCT FROM OLD.billing_reservation_id)
   OR (OLD.billing_state IN ('settled','released') AND NEW.billing_state IS DISTINCT FROM OLD.billing_state)) THEN
   RAISE EXCEPTION 'Browser billing attribution and receipts are immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cloud_browser_billing_delivery BEFORE UPDATE ON cloud_browsers
 FOR EACH ROW EXECUTE FUNCTION guard_cloud_browser_billing_delivery();

ALTER TABLE browser_cookie_imports ADD COLUMN billing_identity JSONB;
