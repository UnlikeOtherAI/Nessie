-- Exact create-attempt receipts contain only operation metadata and native references.
CREATE TABLE "comms_crm_create_attempts" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "actor_id" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "input_hash" TEXT NOT NULL,
  "authority_id" UUID NOT NULL,
  "authority_hash" TEXT NOT NULL,
  "object_id" TEXT NOT NULL,
  "schema_version" TEXT NOT NULL,
  "record_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMP(3),
  CONSTRAINT "comms_crm_create_attempts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "crm_create_attempt_scope_key"
  ON "comms_crm_create_attempts"("organization_id", "team_id", "actor_id", "key");
