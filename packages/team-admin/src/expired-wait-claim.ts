import type { Prisma } from '@prisma/client'

/**
 * Expiry fails the parked run without authorizing its action. Only a separate
 * chat delivery that claimed that checkpoint can carry its work forward. Its
 * descendants retain that delivery in their admission receipts. Never reopen
 * the failed run itself or transfer a different branch onto its budget.
 */
export const hasClaimedExpiredWait = async (tx: Prisma.TransactionClient, failedId: string,
  currentId: string | undefined): Promise<boolean> => {
  if (!currentId || currentId === failedId) return false
  const [claim] = await tx.$queryRaw<{ allowed: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM runs prior
      JOIN run_checkpoints note ON note.run_id = prior.id
      JOIN runs reply ON reply.id = note.consumed_by_run_id AND reply.continuation_of_run_id = prior.id
        AND reply.agent_id = prior.agent_id AND reply.thread_id = prior.thread_id
        AND reply.principal_user_id IS NOT DISTINCT FROM prior.principal_user_id
        AND reply.trigger_message_id IS NOT NULL
        AND reply.trigger_delivery_id IS DISTINCT FROM prior.trigger_delivery_id
        AND reply.goal_budget_root_run_id = COALESCE(prior.goal_budget_root_run_id, prior.id)
      JOIN agent_trigger_deliveries chat ON chat.id = reply.trigger_delivery_id
        AND chat.source = 'explicit_human_start' AND chat.payload->>'kind' = 'conversation_message'
      JOIN independent_run_admission_receipts original ON original.run_id = prior.id
        AND original.verified AND cardinality(original.trigger_delivery_ids) > 0
      JOIN independent_run_admission_receipts claimed ON claimed.run_id = reply.id
        AND claimed.verified AND claimed.nested_lineage IS NOT NULL
        AND original.trigger_delivery_ids <@ claimed.trigger_delivery_ids
      JOIN runs spending ON spending.id = ${currentId}::uuid
        AND spending.goal_budget_root_run_id = reply.goal_budget_root_run_id
      JOIN independent_run_admission_receipts receipt ON receipt.run_id = spending.id
        AND receipt.verified AND receipt.nested_lineage IS NOT NULL
        AND reply.trigger_delivery_id = ANY(receipt.trigger_delivery_ids)
        AND claimed.trigger_delivery_ids <@ receipt.trigger_delivery_ids
      JOIN tasks task ON task.run_id = prior.id
      JOIN task_events event ON event.task_id = task.id AND event.payload->>'runId' = prior.id::text
      WHERE prior.id = ${failedId}::uuid AND prior.status = 'failed' AND prior.cancel_requested_at IS NULL
        AND prior.goal_owner_id IS NULL AND prior.goal_owner_kind IS NULL AND prior.ticket_work_id IS NULL
        AND ((note.reason = 'approval_required' AND event.event_type = 'run.approval_expired'
          AND EXISTS (SELECT 1 FROM approval_requests a WHERE a.run_id = prior.id AND a.status = 'expired'
            AND a.id::text = event.payload->>'approvalId'))
          OR (note.reason = 'card_response' AND event.event_type = 'run.card_expired'
          AND EXISTS (SELECT 1 FROM agent_cards c WHERE c.wait_run_id = prior.id AND c.status = 'expired'
            AND c.id::text = event.payload->>'cardId')))
    ) AS allowed`
  return claim?.allowed === true
}
