import type { Prisma } from '@prisma/client'
import { executorCodingSessionOwnerKey } from '@nessie/db'
import { ticketWorkCodingSessionContext } from '@nessie/schemas'
import { ticketWorkSessionOriginsOf, ticketWorkStartReceiptsOf } from './ticket-work-session-origins.js'

/** A session may already be running before its first report, or outlive the run and its binding. */
export const localTicketSessionKeysForWithdrawal = async (
  tx: Prisma.TransactionClient,
  scope: { executorId: string; organizationId: string; actorUserId: string; agentId: string },
  runningKeys: ReadonlySet<string>,
): Promise<Set<string>> => {
  const { executorId, organizationId, actorUserId, agentId } = scope
  const [bindings, work] = await Promise.all([
    tx.executorBinding.findMany({
      where: { executorId, operationKey: 'mcp.call', codingSessionOwnerKey: { not: null }, standingPolicyId: null,
        ticketWork: { agentId, organizationId, endedAt: null }, run: { agentId } },
      select: { codingSessionOwnerKey: true }, distinct: ['codingSessionOwnerKey'],
    }),
    tx.agentTicketWork.findMany({
      where: { organizationId, agentId, OR: [{ endedAt: null }, { sessionIds: { isEmpty: false } }] },
      select: { id: true, taskId: true, policyId: true, endedAt: true, sessionIds: true, sessionOrigins: true },
    }),
  ])
  const keys = new Set<string>()
  for (const binding of bindings) {
    if (binding.codingSessionOwnerKey) keys.add(binding.codingSessionOwnerKey)
  }
  const keyFor = (contextId: string) => executorCodingSessionOwnerKey(executorId, { actorUserId, agentId, contextId })
  for (const ticket of work) {
    const reportedKey = keyFor(ticketWorkCodingSessionContext(ticket.policyId ?? ticket.id, ticket.taskId))
    if (runningKeys.has(reportedKey)) keys.add(reportedKey)
    const origins = ticketWorkSessionOriginsOf(ticket.sessionOrigins)
    const receipts = Object.values(ticketWorkStartReceiptsOf(ticket.sessionOrigins))
    const candidates = [
      ...ticket.sessionIds.map(id => origins[id]),
      ...receipts.filter(receipt => !receipt.released).map(receipt => receipt.origin),
    ]
    for (const origin of candidates) {
      if (origin?.executorId !== executorId || origin.actorUserId !== actorUserId || !origin.contextId) continue
      const key = keyFor(origin.contextId)
      if (!ticket.endedAt || runningKeys.has(key)) keys.add(key)
    }
  }
  return keys
}
