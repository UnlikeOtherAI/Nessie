import type { PrismaClient } from '@prisma/client'
import type { PoolClient } from 'pg'
import { resolveLearningCohort, selectLearningCohortConfiguration } from '@nessie/memory'
import type { AuthorizedActionContext } from '@nessie/schemas'

export class LegacyMessageCaptureBlocked extends Error {
  override readonly name = 'LegacyMessageCaptureBlocked'
  constructor() { super('legacy_message_capture_disabled_by_cohort') }
}
export type MessageMemoryScope = {
  actorContext: AuthorizedActionContext
  agentIds: readonly string[]
  threadId: string
}

/** Unknown authority is never permission to revive the old writer. */
export const mayCaptureLegacyMessage = async (
  prisma: PrismaClient, input: MessageMemoryScope,
): Promise<boolean> => {
  const actor = input.actorContext
  if (actor.actor.actorType !== 'user'
    || (actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== actor.actor.actorId)) return false
  for (const agentId of input.agentIds) {
    const resolution = await resolveLearningCohort(prisma, { ...input, agentId })
    if (resolution.mode !== 'legacy' || resolution.unavailableReason) return false
  }
  return true
}

/** Serialize the final legacy write with configuration changes, including new rows. */
export const guardLegacyMessageCapture = async (
  client: PoolClient, input: MessageMemoryScope,
): Promise<void> => {
  const actor = input.actorContext
  if (actor.actor.actorType !== 'user'
    || (actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== actor.actor.actorId)) {
    throw new LegacyMessageCaptureBlocked()
  }
  if (input.agentIds.length === 0) return
  // A row lock misses a first-time Remember configuration. SHARE conflicts
  // with INSERT/UPDATE/DELETE but is compatible with other legacy writers.
  // Held only for the final short Thought transaction, never during inference.
  await client.query('LOCK TABLE learning_cohorts IN SHARE MODE')
  const thread = await client.query<{ team_id: string; visibility: string }>(
    `SELECT c.team_id,c.visibility::text FROM threads t JOIN channels c ON c.id=t.channel_id
     WHERE t.id=$1::uuid AND c.organization_id=$2::uuid FOR SHARE OF c,t`, [input.threadId, actor.tenant.organizationId])
  const channel = thread.rows[0]
  if (!channel) throw new LegacyMessageCaptureBlocked()
  const configs = await client.query<{ agent_id: string; scope: string; mode: string }>(
    `SELECT agent_id,scope,mode FROM learning_cohorts WHERE organization_id=$1::uuid
     AND agent_id=ANY($2::uuid[]) AND ((scope='personal' AND user_id=$3::uuid AND team_id IS NULL)
     OR (scope='shared' AND user_id IS NULL AND team_id=$4::uuid))`,
    [actor.tenant.organizationId, input.agentIds, actor.actor.actorId, channel.team_id])
  for (const agentId of input.agentIds) {
    const config = selectLearningCohortConfiguration(
      configs.rows.filter(row => row.agent_id === agentId), channel.visibility)
    if (config && config.mode !== 'legacy') throw new LegacyMessageCaptureBlocked()
  }
}
