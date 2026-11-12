import type { Prisma } from '@prisma/client'

/** A Clients reply the Mac has been handed (docs/standards/imessage.md): never handed again. */
export const IMESSAGE_HANDED_TO_MAC = 'handed_to_mac'
/** A reply the Mac did not collect in this long failed: it never left Nessie. */
export const IMESSAGE_UNCOLLECTED_MS = 2 * 60_000

/**
 * The heartbeat's outbox: replies waiting for this Mac, each marked as handed
 * over in the same update that selects it, so no reply is handed over twice.
 * It holds the channel's lock, the one reply recovery holds while it decides,
 * so a reply is either handed over or failed as never collected — never both.
 */
export const takeIMessageOutboxInTransaction = async (
  tx: Prisma.TransactionClient, commsEndpointId: string, now = new Date(),
): Promise<Array<{ id: string; to: string; text: string }>> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${commsEndpointId}))`
  const waiting = await tx.commsMessage.findMany({
    where: { stream: { endpointId: commsEndpointId }, kind: 'outbound', deliveryState: 'dispatching',
      providerDeliveryStatus: null, dispatchedAt: { gte: new Date(now.getTime() - IMESSAGE_UNCOLLECTED_MS) } },
    select: { id: true, body: true, stream: { select: { customerAddress: true } } },
    orderBy: { dispatchedAt: 'asc' }, take: 10,
  })
  const items: Array<{ id: string; to: string; text: string }> = []
  for (const message of waiting) {
    const handed = await tx.commsMessage.updateMany({
      where: { id: message.id, deliveryState: 'dispatching', providerDeliveryStatus: null },
      data: { providerDeliveryStatus: IMESSAGE_HANDED_TO_MAC },
    })
    if (handed.count === 1 && message.stream) {
      items.push({ id: message.id, to: message.stream.customerAddress, text: message.body })
    }
  }
  return items
}


/** The heartbeat answer's `imessageOutbox` for this Mac: only while Clients mode holds its channel. */
export const executorIMessageOutboxInTransaction = async (
  tx: Prisma.TransactionClient, executorId: string, now = new Date(),
): Promise<Array<{ id: string; to: string; text: string }>> => {
  const row = await tx.executorIMessage.findUnique({
    where: { executorId }, select: { enabled: true, mode: true, commsEndpointId: true },
  })
  if (!row?.enabled || row.mode !== 'clients' || !row.commsEndpointId) return []
  return takeIMessageOutboxInTransaction(tx, row.commsEndpointId, now)
}
