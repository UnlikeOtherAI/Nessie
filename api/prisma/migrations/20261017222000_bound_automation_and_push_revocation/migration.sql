ALTER TABLE "automatic_membership_rules" ADD COLUMN "authorized_assurance_credential_id" UUID;
ALTER TABLE "automatic_membership_reconciliations" ADD COLUMN "authorized_assurance_credential_id" UUID;
ALTER TABLE "web_push_subscriptions" ADD COLUMN "inactive_at" TIMESTAMP(3);
