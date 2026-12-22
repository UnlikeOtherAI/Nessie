import type { HumanAuthorityAdmission } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { TicketTriggerDeliveryPayloadSchema } from '@nessie/schemas'

import { fireTicketWorkReminder } from './agent-reminder-fire.js'
import { reattemptTicketTriggerDelivery } from './ticket-trigger-dispatch.js'
import { wakeStalledTicketWork } from './ticket-work-stall-wake.js'
import { dispatchTicketWorkSession } from './ticket-work-session-wake.js'

/**
 * The delivery-retry poller's arm for a `ticket_changed` trigger: one failed
 * delivery decided again by the door it came through. A reminder is woken
 * again from its row, a quiet wake from its record, and a coding session's
 * wake from the session its payload names; a ticket event and a thread
 * message are decided again by their dispatchers.
 */
export const reattemptTicketWorkDelivery = async (
  prisma: PrismaClient,
  input: {
    organizationId: string | null
    payload: unknown
    retryCount: number
    reuseDeliveryId: string
    retryLeaseUntil?: Date
    triggerId: string
  },
  humanAuthorityAdmission?: HumanAuthorityAdmission,
): Promise<void> => {
  const parsed = TicketTriggerDeliveryPayloadSchema.safeParse(input.payload)
  const retry = {
    reuseDeliveryId: input.reuseDeliveryId, retryCount: input.retryCount, retryLeaseUntil: input.retryLeaseUntil,
  }
  // Before question IDs were retained, a failed question delivery could not identify what to wake for.
  if (!parsed.success && input.payload && typeof input.payload === 'object' && 'eventType' in input.payload
    && input.payload.eventType === 'session' && 'session' in input.payload && input.payload.session
    && typeof input.payload.session === 'object' && 'status' in input.payload.session
    && input.payload.session.status === 'working' && !('questionId' in input.payload.session)) {
    await prisma.agentTriggerDelivery.updateMany({
      where: {
        id: input.reuseDeliveryId, triggerId: input.triggerId, status: 'failed',
        ...(input.retryLeaseUntil ? { nextRetryAt: input.retryLeaseUntil } : {}),
      },
      data: { status: 'skipped', errorMessage: 'no_longer_applies', nextRetryAt: null },
    })
    return
  }
  if (parsed.success && parsed.data.reminderId) {
    await fireTicketWorkReminder(prisma, parsed.data.reminderId, { retry, humanAuthorityAdmission })
    return
  }
  if (parsed.success && parsed.data.session && parsed.data.workId && input.organizationId) {
    await dispatchTicketWorkSession(prisma, {
      organizationId: input.organizationId, workId: parsed.data.workId, ...parsed.data.session,
    }, { retry, humanAuthorityAdmission })
    return
  }
  if (parsed.success && parsed.data.eventType === 'quiet' && parsed.data.workId) {
    // Decided again from the record: work that moved since settles as no longer applying.
    const { followedWakeAt } = parsed.data
    await wakeStalledTicketWork(prisma, parsed.data.workId, {
      retry, humanAuthorityAdmission,
      followedWakeAt: followedWakeAt === undefined || followedWakeAt === null ? followedWakeAt : new Date(followedWakeAt),
    })
    return
  }
  await reattemptTicketTriggerDelivery(prisma, input, { humanAuthorityAdmission })
}
