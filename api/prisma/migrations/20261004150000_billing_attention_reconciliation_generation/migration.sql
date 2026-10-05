CREATE TABLE "billing_attention_reconciliations" (
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "generation" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_attention_reconciliations_pkey"
      PRIMARY KEY ("organization_id", "team_id", "user_id")
);

ALTER TABLE "billing_attention_reconciliations"
  ADD CONSTRAINT "billing_attention_reconciliations_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "billing_attention_reconciliations"
  ADD CONSTRAINT "billing_attention_reconciliations_team_id_fkey"
  FOREIGN KEY ("team_id") REFERENCES "teams"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "billing_attention_reconciliations"
  ADD CONSTRAINT "billing_attention_reconciliations_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
