ALTER TABLE "outcome_job_setup_revisions" ADD COLUMN "proposed_by_run_id" UUID;

ALTER TABLE "outcome_job_setup_revisions" ADD CONSTRAINT "outcome_job_setup_revisions_proposed_by_run_id_fkey"
FOREIGN KEY ("proposed_by_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
