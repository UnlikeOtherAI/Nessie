-- CreateTable
CREATE TABLE "outcome_job_configured_agents" (
    "id" UUID NOT NULL,
    "outcome_job_id" UUID NOT NULL,
    "proposed_key" TEXT NOT NULL,
    "planned_agent_id" UUID NOT NULL,
    "agent_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outcome_job_configured_agents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "outcome_job_configured_agents_planned_agent_id_key" ON "outcome_job_configured_agents"("planned_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "outcome_job_configured_agents_agent_id_key" ON "outcome_job_configured_agents"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "outcome_job_configured_agents_outcome_job_id_proposed_key_key" ON "outcome_job_configured_agents"("outcome_job_id", "proposed_key");

-- AddForeignKey
ALTER TABLE "outcome_job_configured_agents" ADD CONSTRAINT "outcome_job_configured_agents_outcome_job_id_fkey" FOREIGN KEY ("outcome_job_id") REFERENCES "outcome_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_configured_agents" ADD CONSTRAINT "outcome_job_configured_agents_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

