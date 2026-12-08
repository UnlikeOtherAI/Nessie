import type { PrismaClient } from '@prisma/client'
import { writeAuditEntry } from '@nessie/db'
import {
  resolveStaleMailboxSendDispatches,
  sweepDueMailboxSends,
  type HeldMailboxSendDeps,
} from '@nessie/team-admin'

/** The state is already durable: an audit outage never re-opens a send or stops the batch. */
export const writeMailSendAudit = async (
  prisma: PrismaClient,
  input: {
    actorId: string
    id: string
    organizationId: string
    resourceType: 'mailbox_send_action' | 'microsoft_draft_action'
    status: 'sent' | 'delivery_unknown' | 'not_sent'
  },
): Promise<void> => {
  try {
    await writeAuditEntry(prisma, {
      action: input.status === 'sent' ? 'email.sent' : 'email.send_failed',
      actorId: input.actorId,
      actorType: 'system',
      metadata: { status: input.status },
      organizationId: input.organizationId,
      outcome: input.status === 'sent' ? 'success' : 'error',
      requestId: `${input.actorId}:${input.id}`,
      resourceId: input.id,
      resourceType: input.resourceType,
    })
  } catch {
    console.error(`[worker.${input.actorId}] failed to write audit transition`)
  }
}

const audit = (
  prisma: PrismaClient,
  action: { id: string; organizationId: string },
  status: 'sent' | 'delivery_unknown' | 'not_sent',
) => writeMailSendAudit(prisma, {
  actorId: 'mailbox-send-sweep', id: action.id, organizationId: action.organizationId,
  resourceType: 'mailbox_send_action', status,
})

/**
 * A crashed SMTP dispatch has crossed the provider boundary. Settle it once
 * after the claim window rather than making a future replay send another copy.
 */
export const sweepStaleMailboxSendActions = async (
  prisma: PrismaClient,
  deps: { now?: () => Date } = {},
): Promise<number> => {
  const stale = await resolveStaleMailboxSendDispatches(prisma, deps)
  for (const action of stale) await audit(prisma, action, 'delivery_unknown')
  return stale.length
}

/** Send what was held for Undo and is now due. A retry is not yet an outcome. */
export const sweepHeldMailboxSends = async (
  prisma: PrismaClient,
  deps: HeldMailboxSendDeps,
): Promise<void> => {
  for (const outcome of await sweepDueMailboxSends(prisma, deps)) {
    if (outcome.status === 'held') continue
    await audit(prisma, outcome, outcome.status === 'ready' ? 'not_sent' : outcome.status)
  }
}
