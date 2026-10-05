-- UOA's billing authority supplies the attention state and authorized request
-- recipients. Rows are scoped to the exact local team and never mirror money.
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'billing_attention';
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'billing_funding_request';

ALTER TABLE "user_alerts" ADD COLUMN "billing_team_id" UUID;

ALTER TABLE "user_alerts"
  ADD CONSTRAINT "user_alerts_billing_team_id_fkey"
  FOREIGN KEY ("billing_team_id") REFERENCES "teams"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "user_alerts_billing_team_id_user_id_kind_idx"
  ON "user_alerts"("billing_team_id", "user_id", "kind");
