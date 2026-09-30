CREATE TABLE "learning_evaluation_proofs" (
  "id" UUID PRIMARY KEY, "organization_id" UUID NOT NULL, "agent_id" UUID NOT NULL,
  "scope" TEXT NOT NULL CHECK ("scope" IN ('personal','shared')),
  "owner_hash" TEXT NOT NULL, "cohort_hash" TEXT NOT NULL, "body_hash" TEXT NOT NULL UNIQUE,
  "run_id" UUID NOT NULL UNIQUE, "conversation_id" UUID NOT NULL UNIQUE,
  "browser_session_id" UUID NOT NULL UNIQUE,
  "verification" JSONB NOT NULL, "observation" JSONB NOT NULL, "observation_hash" TEXT NOT NULL,
  "revoked_at" TIMESTAMP(3), "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "learning_evaluation_proofs_organization_id_agent_id_idx"
  ON "learning_evaluation_proofs"("organization_id","agent_id");
