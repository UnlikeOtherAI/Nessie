import type { PrismaClient } from '@prisma/client'
import { recoverCommsReply } from './comms-reply-recovery.js'

/** Recovery inspects the existing send receipt; it never invokes a provider. */
export const recoverClientsOutboxSend = async (prisma: PrismaClient, id: string, now = new Date()): Promise<void> => {
  const item = await prisma.clientsOutboxItem.findUnique({ where: { id } })
  if (!item?.sendKey || !['sending', 'delivery_unknown'].includes(item.deliveryState ?? '')) return
  const state = await recoverCommsReply(prisma, item.sendKey, now)
  const message = await prisma.commsMessage.findUnique({ where: { clientRequestId: item.sendKey } })
  if (!state && item.sendStartedAt && item.sendStartedAt.getTime() > now.getTime() - 120_000) return
  const next = state === 'sent' ? 'sent' : state === 'failed' || !state ? 'failed'
    : state === 'delivery_unknown' ? 'delivery_unknown' : 'sending'
  await prisma.clientsOutboxItem.updateMany({ where: { id, sendKey: item.sendKey,
    deliveryState: { in: ['sending', 'delivery_unknown'] } }, data: {
    deliveryState: next === 'sent' ? null : next,
    ...(next === 'sent' ? { status: 'sent', sentAt: message?.occurredAt ?? now } : {}),
    ...(message ? { sentMessageId: message.id } : {}),
    ...(next === 'failed' ? { deliveryCode: message?.deliveryErrorCode ?? item.deliveryCode ?? 'SEND_INTERRUPTED' } : {}),
  } })
}

/** A replica may stop at any point after Send; the ordinary recovery sweep settles its frozen attempt. */
export const sweepClientsOutboxSends = async (prisma: PrismaClient): Promise<void> => {
  const items = await prisma.clientsOutboxItem.findMany({ where: {
    deliveryState: { in: ['sending', 'delivery_unknown'] },
    sendStartedAt: { lt: new Date(Date.now() - 120_000) },
  }, select: { id: true }, orderBy: [{ deliveryState: 'desc' }, { sendStartedAt: 'asc' }], take: 100 })
  for (const item of items) await recoverClientsOutboxSend(prisma, item.id)
}
