import { findTicketWorkRunLineage, runTriggerContributorsAreCurrent } from '@nessie/db'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { revalidateDeepWaterWakeAdmission } from './deepwater-wake-admission.js'
import { revalidateDocumentReview } from './document-trigger-admission.js'
import { revalidateEmailRunAdmission } from './email-run-admission.js'
import { revalidateClientsReplyRunAdmission } from './clients-reply-admission.js'
import { revalidateInternalEventRunAdmission } from './internal-event-run-setup.js'
import { revalidateUnattendedTriggerRunAdmission } from './scheduled-trigger-admission.js'
import type { RunContext } from './types.js'
import { revalidateMailArrivalRun } from './mail-arrival-admission.js'

/** A recheck can propose delivery and health changes. Only cancellation may commit them. */
export type RefusedWake = {
  triggerId: string
  deliveryIds: string[]
  settle: (tx: Prisma.TransactionClient) => Promise<void>
}

export type RunAdmission = 'admitted' | 'cancelled' | RefusedWake

/**
 * Every last-moment admission a queued run passes before its claim: a
 * scheduled run whose authority lapsed while it waited, a customer's wake
 * with nothing left to answer, and an internal event's wake whose trigger
 * stopped or whose recheck no longer admits it
 * (docs/standards/internal-events.md → "When the run starts"). `cancelled`
 * ends the run quietly, before any provider or tool sees its prompt.
 */
export const revalidateQueuedRunAdmission = async (
  prisma: PrismaClient,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext' | 'messageId' | 'batchMessageIds' | 'promptOverride' | 'interactive'>,
  humanAuthorityAdmission?: HumanAuthorityAdmission,
): Promise<RunAdmission> => {
  if (!await runTriggerContributorsAreCurrent(prisma, context.run.id, payload)) return 'cancelled'
  const researchWake = await revalidateDeepWaterWakeAdmission(prisma, {
    runId: context.run.id, threadId: context.run.threadId, agentId: context.agent.id,
    channelId: context.channel.id, organizationId: context.channel.organizationId,
  }, payload, humanAuthorityAdmission)
  if (researchWake !== 'unrelated') return researchWake
  if (context.run.ticketWorkId && !await findTicketWorkRunLineage(prisma, {
    workId: context.run.ticketWorkId, agentId: context.agent.id, threadId: context.run.threadId,
    organizationId: context.channel.organizationId, triggerId: context.run.triggerId,
    triggerDeliveryId: context.run.triggerDeliveryId,
  })) return 'cancelled'
  if (await revalidateDocumentReview(prisma, {
    runId: context.run.id, threadId: context.run.threadId, agentId: context.agent.id,
    channelId: context.channel.id, organizationId: context.channel.organizationId,
  }, payload.actorContext) === 'cancelled') return 'cancelled'
  if (await revalidateEmailRunAdmission(prisma, context, payload) === 'cancelled') return 'cancelled'
  const unattended = await revalidateUnattendedTriggerRunAdmission(prisma, context, payload.actorContext,
    humanAuthorityAdmission)
  if (unattended !== 'admitted') return unattended
  if (await revalidateClientsReplyRunAdmission(prisma, context, payload, humanAuthorityAdmission) === 'cancelled') return 'cancelled'
  if (await revalidateMailArrivalRun(prisma, { ...context.run,
    agentId: context.agent.id, organizationId: context.channel.organizationId }, humanAuthorityAdmission) === 'cancelled') return 'cancelled'
  return revalidateInternalEventRunAdmission(prisma, context, payload, humanAuthorityAdmission)
}
