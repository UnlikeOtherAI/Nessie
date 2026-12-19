import { lockThreadRunSlot, resolveChannelOwningTeamId } from '@nessie/db'
import { Prisma } from '@prisma/client'

import { isSettledScheduledOccurrence } from './scheduled-occurrence.js'
import type { TriggerRunAdmission } from './trigger-run-admission.js'
import type { TriggerRunTarget } from './trigger-run.js'

type TriggerOccurrence = { source: string; dedupeKey?: string; payload: unknown; retry: boolean }

/** Deletion locks the agent before removing its triggers. Take this guard before the first trigger lock. */
export const lockLiveTriggerAgent = async (tx: Prisma.TransactionClient, agentId: string): Promise<boolean> =>
  (await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM agents WHERE id = ${agentId}::uuid AND deleted_at IS NULL FOR SHARE`).length > 0

/** Serialize the fire with trigger edits and removal of its destination grants. */
export const lockTriggerFireScope = async (
  tx: Prisma.TransactionClient,
  trigger: TriggerRunTarget,
  admission: TriggerRunAdmission,
  occurrence: TriggerOccurrence,
): Promise<boolean> => {
  const terminalRetry = occurrence.retry && isSettledScheduledOccurrence(
    { ...trigger, enabled: true, status: 'paused', nextRunAt: null }, occurrence,
  )
  const claim = trigger.schedulerClaim ? Prisma.sql`AND scheduler_claim_id = ${trigger.schedulerClaim.id}::uuid
    AND next_run_at = ${trigger.schedulerClaim.nextRunAt}` : Prisma.empty
  if (!await lockLiveTriggerAgent(tx, trigger.agentId)) return false
  const revision = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM agent_triggers
    WHERE id = ${trigger.id}::uuid AND launch_revision = ${trigger.launchRevision}
      AND type = ${trigger.type}::"AgentTriggerType"
      AND agent_id = ${trigger.agentId}::uuid AND target_channel_id = ${trigger.targetChannelId}::uuid
      AND target_thread_id = ${trigger.targetThreadId}::uuid
      AND config IS NOT DISTINCT FROM ${JSON.stringify(trigger.config) ?? null}::jsonb
      AND enabled AND (status = 'active' OR (${terminalRetry} AND status = 'paused' AND next_run_at IS NULL))
      ${claim}
    FOR NO KEY UPDATE`)
  if (!revision.length) return false

  const { executionOrigin, isPersonalAssistantTrigger } = admission
  const [destination] = await tx.$queryRaw<Array<{ hosted: boolean }>>(Prisma.sql`
    SELECT c.id, o.external_org_id IS NOT NULL AS hosted FROM threads t
    JOIN channels c ON c.id = t.channel_id
    JOIN organizations o ON o.id = c.organization_id
    JOIN agents a ON a.id = ${trigger.agentId}::uuid
    WHERE t.id = ${trigger.targetThreadId}::uuid AND c.id = ${trigger.targetChannelId}::uuid
      AND c.organization_id = ${executionOrigin.organizationId}::uuid AND c.deleted_at IS NULL
      AND a.deleted_at IS NULL AND a.organization_id IS NOT DISTINCT FROM ${trigger.agent.organizationId}::uuid
      AND a.agent_kind = ${trigger.agent.agentKind}::"AgentKind"
      AND a.team_id IS NOT DISTINCT FROM ${trigger.agent.teamId}::uuid
      AND a.project_id IS NOT DISTINCT FROM ${trigger.agent.projectId}::uuid
    FOR SHARE OF t, c, o`)
  if (!destination || destination.hosted !== admission.hosted || await resolveChannelOwningTeamId(tx, {
    channelId: trigger.targetChannelId, organizationId: executionOrigin.organizationId,
  }) !== (executionOrigin.teamId ?? null)) return false

  if (!isPersonalAssistantTrigger) {
    const binding = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM agent_bindings WHERE agent_id = ${trigger.agentId}::uuid
        AND channel_id = ${trigger.targetChannelId}::uuid FOR SHARE`)
    if (!binding.length) return false
  }
  if (executionOrigin.userId) {
    const member = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM channel_members WHERE user_id = ${executionOrigin.userId}::uuid
        AND channel_id = ${trigger.targetChannelId}::uuid FOR SHARE`)
    if (!member.length) return false
  }
  if (destination.hosted) return await admission.consumeHostedAuthority?.(tx) === true
  const authorizingUserId = executionOrigin.userId ?? executionOrigin.authorizer?.userId
  if (authorizingUserId) {
    const membership = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT om.id FROM organization_members om JOIN team_members tm ON tm.user_id = om.user_id
      WHERE om.organization_id = ${executionOrigin.organizationId}::uuid AND om.deactivated_at IS NULL
        AND om.user_id = ${authorizingUserId}::uuid AND tm.team_id = ${executionOrigin.teamId ?? null}::uuid
      FOR SHARE OF om, tm`)
    if (!membership.length) return false
  }
  return true
}

export const lockTriggerFireCommit = async (
  tx: Prisma.TransactionClient,
  trigger: TriggerRunTarget,
  admission: TriggerRunAdmission,
  input: Omit<TriggerOccurrence, 'retry'> & {
    savedMessage: boolean; retryDeliveryId?: string; visibilityRevision: string | null;
    /** The occurrence's thread, whose run slot this fire claims; the target stays the approved address locked below. */
    runThreadId: string
  },
): Promise<boolean> => {
  // Match the lock order used by manual fires before locking the trigger row.
  if (!input.savedMessage) await lockThreadRunSlot(tx, { agentId: trigger.agentId, threadId: input.runThreadId })
  const scopeLocked = await lockTriggerFireScope(tx, trigger, admission, {
    ...input, retry: Boolean(input.retryDeliveryId),
  })
  if (!scopeLocked) return false
  return !input.retryDeliveryId || Boolean(await tx.agentTriggerDelivery.findFirst({
    where: { id: input.retryDeliveryId, triggerId: trigger.id, status: 'failed',
      visibilityRevision: input.visibilityRevision }, select: { id: true },
  }))
}
