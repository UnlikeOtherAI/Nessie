import type { PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { revalidateClientsReplyRunAdmission } from './clients-reply-admission.js'
import { revalidateScheduledTriggerRunAdmission } from './scheduled-trigger-admission.js'
import type { RunContext } from './types.js'

/**
 * Every last-moment admission a queued run passes before its claim: a
 * scheduled run whose authority lapsed while it waited, and a customer's wake
 * with nothing left to answer. `cancelled` ends the run quietly, before any
 * provider or tool sees its prompt.
 */
export const revalidateQueuedRunAdmission = async (
  prisma: PrismaClient,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
): Promise<'admitted' | 'cancelled'> =>
  await revalidateScheduledTriggerRunAdmission(prisma, context) === 'cancelled'
    ? 'cancelled'
    : revalidateClientsReplyRunAdmission(prisma, context, payload)
