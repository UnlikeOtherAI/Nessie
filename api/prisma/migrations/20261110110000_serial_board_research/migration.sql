ALTER TABLE "agent_ticket_work"
  ADD COLUMN "board_research_authorization" JSONB,
  ADD COLUMN "research_ready_event_id" UUID,
  ADD COLUMN "research_handoff_work_id" UUID,
  ADD COLUMN "research_handoff_state" TEXT CHECK ("research_handoff_state" IN ('delivered', 'superseded'));

CREATE TABLE "agent_ticket_work_effects" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "work_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "executor_token" UUID NOT NULL,
  "tool_call_id" TEXT NOT NULL,
  "authorization_id" UUID NOT NULL,
  "authorization_snapshot" JSONB NOT NULL,
  "registry_entry_id" UUID NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "arguments_hash" TEXT NOT NULL,
  "provider_request_id" TEXT NOT NULL,
  "provider_tool" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('read', 'write')),
  "state" TEXT NOT NULL DEFAULT 'dispatched',
  "result_hash" TEXT,
  "reconciled_by_event_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "settled_at" TIMESTAMP(3),
  CONSTRAINT "agent_ticket_work_effects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_ticket_work_effects_state_check"
    CHECK ("state" IN ('dispatched', 'observed', 'unknown', 'reconciled')),
  CONSTRAINT "agent_ticket_work_effects_org_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "agent_ticket_work_effects_run_id_tool_call_id_key"
  ON "agent_ticket_work_effects"("run_id", "tool_call_id");
CREATE INDEX "agent_ticket_work_effects_organization_id_agent_id_state_idx"
  ON "agent_ticket_work_effects"("organization_id", "agent_id", "state");
CREATE UNIQUE INDEX "agent_ticket_work_effects_write_intent_key"
  ON "agent_ticket_work_effects"("work_id", "authorization_id", "registry_entry_id", "arguments_hash")
  WHERE "kind" = 'write';
CREATE INDEX "agent_ticket_work_effects_work_id_state_idx"
  ON "agent_ticket_work_effects"("work_id", "state");

-- Extend canonical completion vocabulary without changing previous terminal invariants.
ALTER TABLE "agent_ticket_work" DROP CONSTRAINT "agent_ticket_work_state_reason_known";
ALTER TABLE "agent_ticket_work" ADD CONSTRAINT "agent_ticket_work_state_reason_known"
  CHECK (
    "state_reason" IS NULL
    OR "state_reason" IN (
      'queued_no_free_machine', 'queued_machines_offline', 'queued_daily_limit',
      'machine_access_not_set_up', 'machine_access_suspended',
      'machine_access_ended', 'machine_offline',
      'limit_wakes', 'limit_hours', 'limit_cost', 'limit_daily',
      'left_flow', 'research_complete', 'research_effect_uncertain', 'merged', 'mover_lost_access', 'trigger_disabled',
      'identity_unverifiable', 'goal_completed', 'goal_stopped'
    )
  );

-- The ended reasons are the same vocabulary as the state reasons.
ALTER TABLE "agent_ticket_work" DROP CONSTRAINT "agent_ticket_work_ended_known";
ALTER TABLE "agent_ticket_work" ADD CONSTRAINT "agent_ticket_work_ended_known"
  CHECK (
    (
      "status" IN ('queued', 'active', 'parked', 'waiting_machine')
      AND "ended_at" IS NULL
      AND "ended_reason" IS NULL
    )
    OR (
      "status" IN ('done', 'cancelled', 'failed')
      AND "ended_at" IS NOT NULL
      AND "ended_reason" IS NOT NULL
      AND "ended_reason" IN (
        'queued_no_free_machine', 'queued_machines_offline', 'queued_daily_limit',
        'machine_access_not_set_up', 'machine_access_suspended',
        'machine_access_ended', 'machine_offline',
        'limit_wakes', 'limit_hours', 'limit_cost', 'limit_daily',
        'left_flow', 'research_complete', 'research_effect_uncertain', 'merged', 'mover_lost_access', 'trigger_disabled',
        'identity_unverifiable', 'goal_completed', 'goal_stopped'
      )
    )
  );


ALTER TABLE "agent_ticket_work" DROP CONSTRAINT "agent_ticket_work_last_wake_reason_known";
ALTER TABLE "agent_ticket_work" ADD CONSTRAINT "agent_ticket_work_last_wake_reason_known"
CHECK ("last_wake_reason" IS NULL OR "last_wake_reason" IN (
'pickup', 'dequeued', 'queued', 'ticket_commented', 'ticket_description_changed',
 'ticket_priority_changed', 'ticket_labels_changed', 'ticket_assignee_changed', 'ticket_moved',
 'thread_message', 'document_changed', 'session_turn_ended', 'session_interrupted', 'session_failed',
 'session_closed', 'reminder', 'quiet', 'machine_back_online', 'research_resumed'));

ALTER TABLE "local_inference_attempts" ADD COLUMN "board_research_input_authority" JSONB;
