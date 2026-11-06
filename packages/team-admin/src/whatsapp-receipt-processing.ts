import type { Prisma, PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, openSecret } from '@nessie/runtime'
import { enqueueQueueJob, teamOrOrganizationScope } from '@nessie/db'
import { commsAttachmentKindOfMime, pendingCommsAttachments } from '@nessie/schemas'
import { WhatsAppProviderMessage } from './whatsapp-provider.js'
import type { WhatsAppRuntime } from './whatsapp-runtime.js'
import { WHATSAPP_RECEIPT_TOPIC } from './whatsapp-receipt-intake.js'
import { twilioInboundMedia } from './twilio-message-media.js'
import { storeCommsInboundMessage } from './comms-inbound-message.js'
import { settleTwilioProviderStatus } from './twilio-delivery-settlement.js'
import { resolveContactIdentity } from './comms-contact-identity.js'

type Runtime = Pick<WhatsAppRuntime, 'prisma' | 'provider' | 'encryption'>

/** Readback and its exact sender binding are persisted before the Inbox transaction, once only. */
export const processWhatsAppReceipt = async (runtime: Runtime, receiptId: string): Promise<void> => {
  const { prisma } = runtime
  let receipt = await prisma.commsWhatsAppReceipt.findUnique({ where: { id: receiptId },
    include: { sender: { include: { business: true } } } })
  if (!receipt || receipt.processedAt) return
  if (!receipt.verifiedAt) {
    const { sender } = receipt
    if (!sender.business.accountSid || !sender.business.authTokenCiphertext
      || sender.business.parentAccountSid !== runtime.provider.parentAccountSid) throw new Error('WHATSAPP_ACCOUNT_UNAVAILABLE')
    const message = await runtime.provider.readMessage({ accountSid: sender.business.accountSid,
      authToken: openSecret(runtime.encryption, sender.business.authTokenCiphertext,
        AT_REST_SECRET_PURPOSE.commsWhatsAppCredential) }, receipt.messageSid)
    const inbound = receipt.kind === 'inbound'
    const fields = receipt.fields as Record<string, string>
    const date = Date.parse(message.date_created)
    // A migrated or earlier account receipt cannot be attributed to a later connection.
    const notBefore = Math.floor((sender.createAttemptedAt?.getTime() ?? Infinity) / 1000) * 1000
    if (message.account_sid !== receipt.accountSid || date < notBefore || date > Date.now() + 300_000
      || (inbound ? message.direction !== 'inbound' || message.status !== 'received'
        || message.to !== `whatsapp:${sender.phoneNumber}`
        || message.from !== fields.From || message.num_media !== fields.NumMedia
        : message.direction === 'inbound' || message.from !== `whatsapp:${sender.phoneNumber}`)) {
      throw new Error('WHATSAPP_MESSAGE_BINDING_MISMATCH')
    }
    await prisma.commsWhatsAppReceipt.updateMany({ where: { id: receipt.id, verifiedAt: null },
      data: { providerMessage: message, verifiedAt: new Date() } })
    receipt = await prisma.commsWhatsAppReceipt.findUniqueOrThrow({ where: { id: receipt.id },
      include: { sender: { include: { business: true } } } })
  }
  const message = WhatsAppProviderMessage.parse(receipt.providerMessage)
  await prisma.$transaction(async tx => {
    // Keep the same endpoint -> stream -> conversation lock order as dispatch and other intake paths.
    const sender = await tx.commsWhatsAppSender.findUniqueOrThrow({ where: { id: receipt!.senderId },
      include: { endpoint: true } })
    const endpoint = sender.endpoint
    if (!endpoint || !['active', 'read_only'].includes(endpoint.status)) throw new Error('WHATSAPP_CHANNEL_NOT_READY')
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
    const liveEndpoint = await tx.commsEndpoint.findUniqueOrThrow({ where: { id: endpoint.id } })
    if (!['active', 'read_only'].includes(liveEndpoint.status)) throw new Error('WHATSAPP_CHANNEL_NOT_READY')
    await tx.$queryRaw`SELECT id FROM comms_whatsapp_receipts WHERE id = ${receiptId}::uuid FOR UPDATE`
    const current = await tx.commsWhatsAppReceipt.findUniqueOrThrow({ where: { id: receiptId } })
    if (current.processedAt) return
    let messageId: string
    if (current.kind === 'inbound') {
      const address = message.from.slice('whatsapp:'.length)
      // Transport identity is a customer address, never a UOA person or authority to run an agent.
      const identity = await resolveContactIdentity(tx, endpoint,
        { provider: 'whatsapp', waId: address, profileName: null }, new Date(message.date_created))
      const media = twilioInboundMedia(current.fields as Record<string, unknown>, {
        accountSid: current.accountSid, messageSid: current.messageSid,
      })
      const stored = await storeCommsInboundMessage(tx, { endpointId: endpoint.id,
        organizationId: endpoint.organizationId, address, identityId: identity?.id ?? null,
        providerMessageId: current.messageSid, body: message.body, occurredAt: new Date(message.date_created),
        attachments: pendingCommsAttachments(media.map(item => commsAttachmentKindOfMime(item?.contentType))),
      })
      messageId = stored.messageId
    } else {
      messageId = await processDelivery(tx, current, message, endpoint.id)
    }
    await tx.commsWhatsAppReceipt.update({ where: { id: current.id }, data: { messageId, processedAt: new Date() } })
  })
}

const processDelivery = async (tx: Prisma.TransactionClient,
  receipt: { sendKey: string | null; messageSid: string; accountSid: string; receivedAt: Date },
  provider: ReturnType<typeof WhatsAppProviderMessage.parse>, endpointId: string): Promise<string> => {
  const outbound = await tx.commsMessage.findFirst({ where: {
    ...(receipt.sendKey ? { clientRequestId: receipt.sendKey } : { providerMessageId: receipt.messageSid }),
    kind: 'outbound', stream: { endpointId },
  }, include: { stream: true } })
  if (!outbound?.clientRequestId || !outbound.stream || !outbound.dispatchedAt
    || (outbound.providerMessageId && outbound.providerMessageId !== receipt.messageSid)
    || provider.to !== `whatsapp:${outbound.stream.customerAddress}` || provider.body !== outbound.body
    || Date.parse(provider.date_created) < Math.floor(outbound.dispatchedAt.getTime() / 1000) * 1000) {
    throw new Error('WHATSAPP_OUTBOUND_RECEIPT_UNMATCHED')
  }
  await settleTwilioProviderStatus(tx, { channel: 'whatsapp', clientRequestId: outbound.clientRequestId,
    accountSid: receipt.accountSid, messageSid: receipt.messageSid, status: provider.status,
    errorCode: provider.error_code === null ? null : `TWILIO_${provider.error_code}`, at: receipt.receivedAt })
  return outbound.id
}

/** Recreate exhausted queue work from its retained receipt; never delete or edit the old job to recover. */
export const sweepWhatsAppReceipts = async (prisma: PrismaClient, now = new Date()): Promise<void> => {
  const cutoff = new Date(now.getTime() - 300_000)
  const receipts = await prisma.commsWhatsAppReceipt.findMany({ where: { processedAt: null,
    recoveryQueuedAt: { lt: cutoff } }, orderBy: [{ recoveryQueuedAt: 'asc' }, { id: 'asc' }], take: 20 })
  for (const receipt of receipts) await prisma.$transaction(async tx => {
    const claimed = await tx.commsWhatsAppReceipt.updateMany({ where: { id: receipt.id, processedAt: null,
      recoveryQueuedAt: receipt.recoveryQueuedAt }, data: { recoveryQueuedAt: now } })
    if (claimed.count) await enqueueQueueJob(tx, { topic: WHATSAPP_RECEIPT_TOPIC, payload: { receiptId: receipt.id },
      idempotencyKey: `whatsapp-receipt:${receipt.id}:recovery:${Math.floor(now.getTime() / 300_000)}`, maxAttempts: 5 })
  })
}

/** Publication can be retried after projection without creating another Inbox message. */
export const publishWhatsAppReceiptRealtime = async (prisma: PrismaClient,
  realtime: Pick<import('@nessie/runtime').PgRealtimeTransport, 'publishWs'>, receiptId: string) => {
  const receipt = await prisma.commsWhatsAppReceipt.findUnique({ where: { id: receiptId },
    include: { sender: { include: { endpoint: true } } } })
  const endpoint = receipt?.sender.endpoint
  if (!receipt?.processedAt || !receipt.messageId || !endpoint) return
  const message = await prisma.commsMessage.findUnique({ where: { id: receipt.messageId },
    select: { conversationId: true } })
  if (!message) return
  await realtime.publishWs([teamOrOrganizationScope({ organizationId: endpoint.organizationId,
    teamId: endpoint.teamId })],
    { event: 'comms.updated', data: { endpointId: endpoint.id, conversationId: message.conversationId },
      idempotencyKey: `whatsapp-receipt:${receipt.id}:changed`, ts: receipt.processedAt.toISOString() })
}
