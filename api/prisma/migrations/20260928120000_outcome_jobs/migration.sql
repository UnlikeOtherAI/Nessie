-- AlterTable
ALTER TABLE "agent_delegations" ADD COLUMN     "outcome_job_id" UUID;

-- AlterTable
ALTER TABLE "inference_routing_profiles" ADD COLUMN     "cost_source" TEXT,
ADD COLUMN     "cost_unit" TEXT,
ADD COLUMN     "current_revision_id" UUID,
ADD COLUMN     "data_handling" TEXT,
ADD COLUMN     "estimated_unit_cost" DECIMAL(16,6),
ADD COLUMN     "guidance" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "intended_uses" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "latency_expectation" TEXT,
ADD COLUMN     "limitations" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "pricing_as_of" TIMESTAMP(3),
ADD COLUMN     "pricing_currency" TEXT;

-- AlterTable
ALTER TABLE "runs" ADD COLUMN     "outcome_job_id" UUID;

-- CreateTable
CREATE TABLE "outcome_jobs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "requester_user_id" UUID NOT NULL,
    "origin_thread_id" UUID NOT NULL,
    "root_run_id" UUID,
    "lead_agent_id" UUID NOT NULL,
    "project_id" UUID,
    "task_id" UUID,
    "title" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'planning',
    "current_setup_revision_id" UUID,
    "approved_setup_revision_id" UUID,
    "completed_at" TIMESTAMP(3),
    "stopped_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outcome_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outcome_job_setup_revisions" (
    "id" UUID NOT NULL,
    "outcome_job_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "proposal" JSONB NOT NULL,
    "proposed_by_agent_id" UUID,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMP(3),
    "approval_card_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outcome_job_setup_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outcome_job_specialists" (
    "id" UUID NOT NULL,
    "outcome_job_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "coordinator_agent_id" UUID NOT NULL,
    "specialist_agent_id" UUID NOT NULL,
    "setup_revision_id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "lifetime" TEXT NOT NULL,
    "routing_profile_id" UUID,
    "routing_profile_revision_id" UUID,
    "target_owner_user_id" UUID,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outcome_job_specialists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outcome_job_access_blocks" (
    "id" UUID NOT NULL,
    "outcome_job_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "run_id" UUID,
    "delegation_id" UUID,
    "operation_key" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "resource_ref" TEXT NOT NULL,
    "setup_href" TEXT,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "completed_effects" JSONB NOT NULL DEFAULT '[]',
    "claimed_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outcome_job_access_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outcome_job_artifacts" (
    "id" UUID NOT NULL,
    "outcome_job_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "summary" TEXT,
    "produced_by_agent_id" UUID,
    "produced_by_run_id" UUID,
    "disclosure_basis" JSONB NOT NULL DEFAULT '[]',
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outcome_job_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inference_routing_profile_revisions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_by_actor_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inference_routing_profile_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "outcome_jobs_root_run_id_key" ON "outcome_jobs"("root_run_id");

-- CreateIndex
CREATE INDEX "outcome_jobs_organization_id_requester_user_id_created_at_idx" ON "outcome_jobs"("organization_id", "requester_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "outcome_jobs_origin_thread_id_created_at_idx" ON "outcome_jobs"("origin_thread_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "outcome_job_setup_revisions_outcome_job_id_approved_at_idx" ON "outcome_job_setup_revisions"("outcome_job_id", "approved_at");

-- CreateIndex
CREATE UNIQUE INDEX "outcome_job_setup_revisions_outcome_job_id_revision_key" ON "outcome_job_setup_revisions"("outcome_job_id", "revision");

-- CreateIndex
CREATE INDEX "outcome_job_specialists_organization_id_specialist_agent_id_idx" ON "outcome_job_specialists"("organization_id", "specialist_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "outcome_job_specialists_outcome_job_id_coordinator_agent_id_key" ON "outcome_job_specialists"("outcome_job_id", "coordinator_agent_id", "specialist_agent_id");

-- CreateIndex
CREATE INDEX "outcome_job_access_blocks_outcome_job_id_status_idx" ON "outcome_job_access_blocks"("outcome_job_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "outcome_job_access_blocks_outcome_job_id_operation_key_key" ON "outcome_job_access_blocks"("outcome_job_id", "operation_key");

-- CreateIndex
CREATE INDEX "outcome_job_artifacts_organization_id_resource_id_idx" ON "outcome_job_artifacts"("organization_id", "resource_id");

-- CreateIndex
CREATE UNIQUE INDEX "outcome_job_artifacts_outcome_job_id_kind_resource_id_key" ON "outcome_job_artifacts"("outcome_job_id", "kind", "resource_id");

-- CreateIndex
CREATE INDEX "inference_routing_profile_revisions_organization_id_profile_idx" ON "inference_routing_profile_revisions"("organization_id", "profile_id");

-- CreateIndex
CREATE UNIQUE INDEX "inference_routing_profile_revisions_profile_id_revision_key" ON "inference_routing_profile_revisions"("profile_id", "revision");

-- CreateIndex
CREATE INDEX "agent_delegations_outcome_job_id_status_idx" ON "agent_delegations"("outcome_job_id", "status");

-- CreateIndex
CREATE INDEX "runs_outcome_job_id_status_idx" ON "runs"("outcome_job_id", "status");

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_outcome_job_id_fkey" FOREIGN KEY ("outcome_job_id") REFERENCES "outcome_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_current_setup_revision_id_fkey" FOREIGN KEY ("current_setup_revision_id") REFERENCES "outcome_job_setup_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_approved_setup_revision_id_fkey" FOREIGN KEY ("approved_setup_revision_id") REFERENCES "outcome_job_setup_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_requester_user_id_fkey" FOREIGN KEY ("requester_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_origin_thread_id_fkey" FOREIGN KEY ("origin_thread_id") REFERENCES "threads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_root_run_id_fkey" FOREIGN KEY ("root_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_lead_agent_id_fkey" FOREIGN KEY ("lead_agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_jobs" ADD CONSTRAINT "outcome_jobs_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_setup_revisions" ADD CONSTRAINT "outcome_job_setup_revisions_outcome_job_id_fkey" FOREIGN KEY ("outcome_job_id") REFERENCES "outcome_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_setup_revisions" ADD CONSTRAINT "outcome_job_setup_revisions_proposed_by_agent_id_fkey" FOREIGN KEY ("proposed_by_agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_setup_revisions" ADD CONSTRAINT "outcome_job_setup_revisions_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_setup_revisions" ADD CONSTRAINT "outcome_job_setup_revisions_approval_card_id_fkey" FOREIGN KEY ("approval_card_id") REFERENCES "agent_cards"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_specialists" ADD CONSTRAINT "outcome_job_specialists_outcome_job_id_fkey" FOREIGN KEY ("outcome_job_id") REFERENCES "outcome_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_specialists" ADD CONSTRAINT "outcome_job_specialists_coordinator_agent_id_fkey" FOREIGN KEY ("coordinator_agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_specialists" ADD CONSTRAINT "outcome_job_specialists_specialist_agent_id_fkey" FOREIGN KEY ("specialist_agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_specialists" ADD CONSTRAINT "outcome_job_specialists_setup_revision_id_fkey" FOREIGN KEY ("setup_revision_id") REFERENCES "outcome_job_setup_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_specialists" ADD CONSTRAINT "outcome_job_specialists_routing_profile_id_fkey" FOREIGN KEY ("routing_profile_id") REFERENCES "inference_routing_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_specialists" ADD CONSTRAINT "outcome_job_specialists_routing_profile_revision_id_fkey" FOREIGN KEY ("routing_profile_revision_id") REFERENCES "inference_routing_profile_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_specialists" ADD CONSTRAINT "outcome_job_specialists_target_owner_user_id_fkey" FOREIGN KEY ("target_owner_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_access_blocks" ADD CONSTRAINT "outcome_job_access_blocks_outcome_job_id_fkey" FOREIGN KEY ("outcome_job_id") REFERENCES "outcome_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_access_blocks" ADD CONSTRAINT "outcome_job_access_blocks_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_access_blocks" ADD CONSTRAINT "outcome_job_access_blocks_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_access_blocks" ADD CONSTRAINT "outcome_job_access_blocks_delegation_id_fkey" FOREIGN KEY ("delegation_id") REFERENCES "agent_delegations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_artifacts" ADD CONSTRAINT "outcome_job_artifacts_outcome_job_id_fkey" FOREIGN KEY ("outcome_job_id") REFERENCES "outcome_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_artifacts" ADD CONSTRAINT "outcome_job_artifacts_produced_by_agent_id_fkey" FOREIGN KEY ("produced_by_agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outcome_job_artifacts" ADD CONSTRAINT "outcome_job_artifacts_produced_by_run_id_fkey" FOREIGN KEY ("produced_by_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inference_routing_profiles" ADD CONSTRAINT "inference_routing_profiles_current_revision_id_fkey" FOREIGN KEY ("current_revision_id") REFERENCES "inference_routing_profile_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inference_routing_profile_revisions" ADD CONSTRAINT "inference_routing_profile_revisions_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "inference_routing_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inference_routing_profile_revisions" ADD CONSTRAINT "inference_routing_profile_revisions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "runs" ADD CONSTRAINT "runs_outcome_job_id_fkey" FOREIGN KEY ("outcome_job_id") REFERENCES "outcome_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

