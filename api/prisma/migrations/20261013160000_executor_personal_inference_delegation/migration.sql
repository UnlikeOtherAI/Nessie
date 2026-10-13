-- Public, scoped host authority only. Provider tokens remain on the interactive user's computer.
CREATE TABLE "executor_personal_inference_delegations" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(), "executor_id" UUID NOT NULL,
  "profile_id" UUID NOT NULL, "team_id" TEXT NOT NULL, "organization_id" UUID NOT NULL,
  "owner_user_id" UUID NOT NULL, "owner_subject" TEXT NOT NULL, "identity_issuer" TEXT NOT NULL,
  "server_origin" TEXT NOT NULL, "public_key" TEXT NOT NULL, "public_key_fingerprint" TEXT NOT NULL,
  "parent_connection_epoch" BIGINT NOT NULL, "expires_at" TIMESTAMP(3) NOT NULL,
  "revoked_at" TIMESTAMP(3), "receipt_only_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "personal_delegation_executor_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE RESTRICT,
  CONSTRAINT "personal_delegation_epoch_chk" CHECK ("parent_connection_epoch" > 0)
);
CREATE UNIQUE INDEX "executor_personal_inference_delegations_executor_id_profile_id_key"
  ON "executor_personal_inference_delegations" ("executor_id", "profile_id");
CREATE INDEX "executor_personal_inference_delegations_executor_id_expires_at_idx"
  ON "executor_personal_inference_delegations" ("executor_id", "expires_at");

CREATE TABLE "executor_personal_inference_challenges" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(), "executor_id" UUID NOT NULL, "profile_id" UUID NOT NULL,
  "public_key" TEXT NOT NULL, "public_key_fingerprint" TEXT NOT NULL, "parent_connection_epoch" BIGINT NOT NULL,
  "authority_digest" TEXT NOT NULL, "authority" JSONB NOT NULL, "nonce" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL, "consumed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "personal_challenge_executor_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE RESTRICT,
  CONSTRAINT "personal_challenge_epoch_chk" CHECK ("parent_connection_epoch" > 0)
);
CREATE UNIQUE INDEX "executor_personal_inference_challenges_nonce_key" ON "executor_personal_inference_challenges" ("nonce");
CREATE INDEX "executor_personal_inference_challenges_executor_id_expires_at_idx"
  ON "executor_personal_inference_challenges" ("executor_id", "expires_at");

ALTER TABLE "local_inference_hosts" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'local_weights',
  ADD COLUMN "personal_profile_id" UUID, ADD COLUMN "personal_team_id" TEXT, ADD COLUMN "personal_delegation_id" UUID;
ALTER TABLE "local_inference_hosts" DROP CONSTRAINT "local_inference_host_transport_authority_chk";
ALTER TABLE "local_inference_hosts" ADD CONSTRAINT "local_inference_host_transport_authority_chk" CHECK (
  ("role" = 'local_weights' AND "personal_profile_id" IS NULL AND "personal_team_id" IS NULL AND "personal_delegation_id" IS NULL
    AND (("transport" = 'executor' AND "executor_id" IS NOT NULL AND "public_key" IS NULL AND "public_key_fingerprint" IS NULL)
      OR ("transport" = 'desktop' AND "executor_id" IS NULL AND "public_key" IS NOT NULL AND "public_key_fingerprint" IS NOT NULL)))
  OR ("role" = 'chatgpt' AND "transport" = 'executor' AND "executor_id" IS NOT NULL
    AND "personal_profile_id" IS NOT NULL AND "personal_team_id" IS NOT NULL AND "personal_delegation_id" IS NOT NULL
    AND "public_key" IS NOT NULL AND "public_key_fingerprint" IS NOT NULL)
);
DROP INDEX "local_inference_hosts_executor_id_key";
CREATE UNIQUE INDEX "local_inference_hosts_local_executor_unique" ON "local_inference_hosts" ("executor_id")
  WHERE "role" = 'local_weights' AND "executor_id" IS NOT NULL;
CREATE UNIQUE INDEX "local_inference_hosts_executor_id_role_personal_profile_id_key"
  ON "local_inference_hosts" ("executor_id", "role", "personal_profile_id");
CREATE UNIQUE INDEX "local_inference_hosts_personal_delegation_id_key" ON "local_inference_hosts" ("personal_delegation_id");
ALTER TABLE "local_inference_hosts" ADD CONSTRAINT "local_inference_hosts_personal_delegation_id_fkey"
  FOREIGN KEY ("personal_delegation_id") REFERENCES "executor_personal_inference_delegations" ("id") ON DELETE RESTRICT;
