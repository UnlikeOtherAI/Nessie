import type { PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { revalidateInternalEventRunAdmission } from './internal-event-run-setup.js'
import { revalidateScheduledTriggerRunAdmission } from './scheduled-trigger-admission.js'
import type { RunContext } from './types.js'

/**
 * Every last-moment admission a queued run passes before its claim: a
 * scheduled run whose authority lapsed while it waited, and an internal
 * event's wake — a customer's among them — whose trigger stopped or whose
 * recheck no longer admits it (docs/standards/internal-events.md → "When the
 * run starts"). `cancelled` ends the run quietly, before any provider or tool
 * sees its prompt.
 */
export const revalidateQueuedRunAdmission = async (
  prisma: PrismaClient,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext' | 'messageId'>,
): Promise<'admitted' | 'cancelled'> => {
  if (await revalidateScheduledTriggerRunAdmission(prisma, context) === 'cancelled') return 'cancelled'
  return revalidateInternalEventRunAdmission(prisma, context, payload)
}
