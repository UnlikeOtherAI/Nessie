ALTER TABLE "outcome_jobs" ADD COLUMN "saved_lead_agent_id" UUID,
ADD COLUMN "saved_at" TIMESTAMP(3);

ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_saved_lead_agent_id_fkey"
FOREIGN KEY ("saved_lead_agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
