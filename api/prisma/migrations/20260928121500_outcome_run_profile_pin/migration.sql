-- Record the actual model choice used by each run before its revision FK is installed.
ALTER TABLE "runs" ADD COLUMN "outcome_profile_revision_id" UUID,
ADD COLUMN "outcome_model_provider" TEXT,
ADD COLUMN "outcome_model" TEXT;
