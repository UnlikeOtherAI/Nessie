-- A `deep_crm_*` alert points at the team's DeepCRM enablement: the relation
-- is what revalidates it on every bell read (the team still on DeepCRM, its
-- sync still needing Sync as me), and deleting the team or the organisation
-- cascades the row away. Nullable and additive, so the previous build's
-- client, which never selects it, is unaffected.
ALTER TABLE "user_alerts" ADD COLUMN "product_team_enablement_id" UUID;

CREATE INDEX "user_alerts_product_team_enablement_id_idx" ON "user_alerts"("product_team_enablement_id");

ALTER TABLE "user_alerts"
  ADD CONSTRAINT "user_alerts_product_team_enablement_id_fkey"
  FOREIGN KEY ("product_team_enablement_id") REFERENCES "product_team_enablements"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
