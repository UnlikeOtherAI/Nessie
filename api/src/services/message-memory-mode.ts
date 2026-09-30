import type { PrismaClient } from '@prisma/client'
import type { PoolClient } from 'pg'
import { resolveLearningCohort, guardLegacyLearningWrite, LegacyLearningWriteBlocked } from '@nessie/memory'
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
    || (actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== actor.actor.actorId)) {
    return false
  }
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
  try {
    await guardLegacyLearningWrite(client, { organizationId: actor.tenant.organizationId,
      userId: actor.actor.actorId, agentIds: input.agentIds, threadId: input.threadId })
  } catch (error) {
    if (error instanceof LegacyLearningWriteBlocked) throw new LegacyMessageCaptureBlocked()
    throw error
  }
}
