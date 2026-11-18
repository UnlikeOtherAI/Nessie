-- Validate the two foreign keys `20261118150000_connection_health` added NOT
-- VALID. They already bind every write; this proves the existing rows (whose
-- columns are NULL) satisfy them. VALIDATE CONSTRAINT scans `user_alerts`
-- under SHARE UPDATE EXCLUSIVE, which blocks no reads or writes.
ALTER TABLE "user_alerts" VALIDATE CONSTRAINT "user_alerts_comms_connection_id_fkey";
ALTER TABLE "user_alerts" VALIDATE CONSTRAINT "user_alerts_mailbox_connection_id_fkey";
