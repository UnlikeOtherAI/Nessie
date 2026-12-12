import type { PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { parseAgentId, parseOrganizationId, parseTaskId, parseUserId } from '@nessie/schemas'

export type TicketPublicationRealtime = {
  publishWs: (...args: Parameters<PgRealtimeTransport['publishWs']>) => Promise<unknown>
}

/** Content-free committed-state invalidation, only to the exact approval owner. */
export const publishTicketPublicationStatus = async (
  prisma: PrismaClient, publicationId: string, realtime?: TicketPublicationRealtime,
): Promise<void> => {
  if (!realtime) return
  const row = await prisma.ticketCommentPublication.findUnique({ where: { id: publicationId },
    include: { approval: true } })
  const approval = row?.approval
  if (!row || !approval || !['unknown', 'posted', 'completed', 'discarded'].includes(row.state)) return
  const resolvedAt = (approval.resolvedAt ?? approval.createdAt).toISOString()
  await realtime.publishWs([{ kind: 'user', organizationId: parseOrganizationId(row.organizationId),
    userId: parseUserId(row.ownerUserId) }], {
    event: 'approval.resolved', ts: resolvedAt,
    idempotencyKey: `ticket-publication:${row.id}:${row.state}:${approval.status}`,
    data: { approvalId: approval.id, taskId: parseTaskId(row.taskId), agentId: parseAgentId(row.agentId),
      outcome: approval.status === 'rejected' ? 'rejected' : approval.status === 'expired' ? 'expired' : 'approved',
      resolvedAt },
  }).catch(() => {
    // Committed publication evidence must not fail because its notification was unavailable.
    console.error('[ticket-publication] Could not announce committed approval status.')
  })
}
