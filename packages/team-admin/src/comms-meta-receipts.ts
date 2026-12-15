import type { PrismaClient } from '@prisma/client'
import type { MetaReceiptEvent } from '@nessie/comms-meta'

import { applyCommsStreamReceipt } from './comms-delivery-receipts.js'

/**
 * One endpoint's Messenger and Instagram receipts, oldest first, each one
 * UPDATE over its customer's stream (`applyCommsStreamReceipt`). Run after
 * the same delivery's messages, so an echo that settles a send to `sent`
 * lands before the receipt that covers it. A receipt for a customer Nessie
 * has no stream for, or for another account, changes nothing. Answers how
 * many replies moved.
 */
export const importCommsMetaReceipts = async (
  prisma: PrismaClient,
  input: { endpointId: string; receipts: readonly MetaReceiptEvent[] },
): Promise<{ receipted: number }> => {
  const endpoint = await prisma.commsEndpoint.findUnique({
    where: { id: input.endpointId },
    select: { provider: true, externalAccountId: true },
  })
  if (!endpoint || (endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram')) return { receipted: 0 }
  const receipts = input.receipts
    .filter((receipt) => receipt.provider === endpoint.provider && receipt.accountId === endpoint.externalAccountId)
    .sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt))
  const streams = new Map<string, string | null>()
  let receipted = 0
  for (const receipt of receipts) {
    if (!streams.has(receipt.customerId)) {
      const stream = await prisma.commsStream.findUnique({
        where: { endpointId_externalStreamId: { endpointId: input.endpointId, externalStreamId: receipt.customerId } },
        select: { id: true },
      })
      streams.set(receipt.customerId, stream?.id ?? null)
    }
    const streamId = streams.get(receipt.customerId)
    if (!streamId) continue
    receipted += await applyCommsStreamReceipt(prisma, {
      streamId,
      kind: receipt.kind,
      through: receipt.watermark ? new Date(receipt.watermark) : null,
      providerMessageIds: receipt.messageIds,
      at: new Date(receipt.occurredAt),
    })
  }
  return { receipted }
}
