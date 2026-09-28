-- AlterTable
ALTER TABLE "runs" ADD COLUMN "outcome_profile_revision_id" UUID,
ADD COLUMN "outcome_model_provider" TEXT,
ADD COLUMN "outcome_model" TEXT;

ALTER TABLE "outcome_job_access_blocks" ADD COLUMN     "resource_id" TEXT NOT NULL,
ADD COLUMN     "resource_kind" TEXT NOT NULL,
ADD COLUMN     "tool_id" TEXT;

-- AddForeignKey
ALTER TABLE "runs" ADD CONSTRAINT "runs_outcome_profile_revision_id_fkey" FOREIGN KEY ("outcome_profile_revision_id") REFERENCES "inference_routing_profile_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

