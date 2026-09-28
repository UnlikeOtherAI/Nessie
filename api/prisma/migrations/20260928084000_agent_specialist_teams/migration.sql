-- AlterTable
ALTER TABLE "runs" ADD COLUMN     "delegation_depth" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "delegation_invocation_id" UUID,
ADD COLUMN     "delegation_root_run_id" UUID;

-- CreateTable
CREATE TABLE "agent_specialists" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "coordinator_agent_id" UUID NOT NULL,
    "specialist_agent_id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" UUID NOT NULL,
    "target_owner_user_id" UUID,
    "enlistment_actor_context" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_specialists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_specialist_graph_revisions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "root_agent_id" UUID NOT NULL,
    "content_hash" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_specialist_graph_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_delegations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "root_run_id" UUID NOT NULL,
    "parent_run_id" UUID NOT NULL,
    "coordinator_agent_id" UUID NOT NULL,
    "target_agent_id" UUID NOT NULL,
    "target_run_id" UUID,
    "requesting_user_id" UUID,
    "relationship_id" UUID,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "correlation_key" TEXT NOT NULL,
    "depth" INTEGER NOT NULL,
    "brief" TEXT NOT NULL,
    "actor_context" JSONB NOT NULL,
    "brief_disclosure_basis" JSONB NOT NULL DEFAULT '[]',
    "brief_private_sources" JSONB NOT NULL DEFAULT '[]',
    "result_text" TEXT,
    "result_disclosure_basis" JSONB NOT NULL DEFAULT '[]',
    "result_private_sources" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "return_thread_id" UUID NOT NULL,
    "dependencies" JSONB NOT NULL DEFAULT '[]',
    "root_agent_limits" JSONB,
    "continuation_run_id" UUID,
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "agent_delegations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_specialists_organization_id_specialist_agent_id_idx" ON "agent_specialists"("organization_id", "specialist_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_specialists_coordinator_agent_id_specialist_agent_id_key" ON "agent_specialists"("coordinator_agent_id", "specialist_agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_specialist_graph_revisions_organization_id_root_agent_key" ON "agent_specialist_graph_revisions"("organization_id", "root_agent_id", "content_hash");

-- CreateIndex
CREATE UNIQUE INDEX "agent_delegations_correlation_key_key" ON "agent_delegations"("correlation_key");

-- CreateIndex
CREATE INDEX "agent_delegations_organization_id_root_run_id_status_idx" ON "agent_delegations"("organization_id", "root_run_id", "status");

-- CreateIndex
CREATE INDEX "agent_delegations_parent_run_id_delivered_at_idx" ON "agent_delegations"("parent_run_id", "delivered_at");

-- CreateIndex
CREATE INDEX "agent_delegations_relationship_id_status_idx" ON "agent_delegations"("relationship_id", "status");

-- CreateIndex
CREATE INDEX "agent_delegations_target_run_id_idx" ON "agent_delegations"("target_run_id");

-- New nullable columns have no populated keys during this additive migration.
-- PostgreSQL executes this multi-statement migration transactionally.
CREATE INDEX "runs_delegation_root_run_id_idx" ON "runs"("delegation_root_run_id");

-- CreateIndex
CREATE INDEX "runs_delegation_invocation_id_idx" ON "runs"("delegation_invocation_id");

-- AddForeignKey
ALTER TABLE "agent_specialists" ADD CONSTRAINT "agent_specialists_organization_id_coordinator_agent_id_fkey" FOREIGN KEY ("organization_id", "coordinator_agent_id") REFERENCES "agents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_specialists" ADD CONSTRAINT "agent_specialists_organization_id_specialist_agent_id_fkey" FOREIGN KEY ("organization_id", "specialist_agent_id") REFERENCES "agents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_specialist_graph_revisions" ADD CONSTRAINT "agent_specialist_graph_revisions_organization_id_root_agen_fkey" FOREIGN KEY ("organization_id", "root_agent_id") REFERENCES "agents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_organization_id_coordinator_agent_id_fkey" FOREIGN KEY ("organization_id", "coordinator_agent_id") REFERENCES "agents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_organization_id_target_agent_id_fkey" FOREIGN KEY ("organization_id", "target_agent_id") REFERENCES "agents"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_root_run_id_fkey" FOREIGN KEY ("root_run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_parent_run_id_fkey" FOREIGN KEY ("parent_run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_target_run_id_fkey" FOREIGN KEY ("target_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_continuation_run_id_fkey" FOREIGN KEY ("continuation_run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_delegations" ADD CONSTRAINT "agent_delegations_relationship_id_fkey" FOREIGN KEY ("relationship_id") REFERENCES "agent_specialists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "runs" ADD CONSTRAINT "runs_delegation_invocation_id_fkey" FOREIGN KEY ("delegation_invocation_id") REFERENCES "agent_delegations"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Structural constraints apply to every writer, including worker admission.
ALTER TABLE "agent_specialists"
  ADD CONSTRAINT "agent_specialists_distinct_agents" CHECK ("coordinator_agent_id" <> "specialist_agent_id"),
  ADD CONSTRAINT "agent_specialists_purpose_length" CHECK (length(trim("purpose")) BETWEEN 1 AND 1000);
ALTER TABLE "agent_delegations"
  ADD CONSTRAINT "agent_delegations_kind_check" CHECK ("kind" IN ('specialist', 'temporary')),
  ADD CONSTRAINT "agent_delegations_status_check" CHECK ("status" IN ('queued', 'working', 'awaiting_input', 'completed', 'failed', 'cancelled')),
  ADD CONSTRAINT "agent_delegations_depth_check" CHECK ("depth" BETWEEN 1 AND 8);
ALTER TABLE "runs" ADD CONSTRAINT "runs_delegation_depth_check" CHECK ("delegation_depth" BETWEEN 0 AND 8);

