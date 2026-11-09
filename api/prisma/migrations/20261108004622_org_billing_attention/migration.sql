-- Organisation notification ordering must survive a selected-team change or
-- deletion. Retain the legacy team counters/alerts; do not adopt their scope.
CREATE TABLE "billing_organization_attention_reconciliations" (
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "generation" BIGINT NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "billing_organization_attention_reconciliations_pkey"
    PRIMARY KEY ("organization_id", "user_id"),
  CONSTRAINT "billing_org_attention_organization_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "billing_org_attention_user_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
