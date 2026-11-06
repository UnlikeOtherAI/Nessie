import { z } from 'zod'
import { AT_REST_SECRET_PURPOSE, openSecret } from '@nessie/runtime'
import { enqueueQueueJob } from '@nessie/db'
import { smsSid } from './sms-provider-request.js'
import { verifyTwilioWebhook } from './twilio-webhook.js'
import { WhatsAppAddress, WhatsAppMessageSid } from './whatsapp-provider.js'
import { WhatsAppConnectError } from './whatsapp-connect-authority.js'
import { whatsappSenderCallbacks } from './whatsapp-registration.js'
import type { WhatsAppRuntime } from './whatsapp-runtime.js'

export const WHATSAPP_RECEIPT_TOPIC = 'comms.whatsapp.receipt'
const Common = z.object({ AccountSid: smsSid('AC'), MessageSid: WhatsAppMessageSid })
const Inbound = Common.extend({ From: WhatsAppAddress, To: WhatsAppAddress,
  NumMedia: z.string().regex(/^(?:\d|10)$/) })
const Delivery = Common.extend({ MessageStatus: z.enum(['accepted', 'scheduled', 'queued', 'sending', 'sent',
  'delivered', 'read', 'undelivered', 'failed', 'canceled']) })

/** Capture the signed notification before network readback. A provider outage must never lose an arrival. */
export const captureWhatsAppReceipt = async (runtime: WhatsAppRuntime, input: {
  senderId: string; kind: 'inbound' | 'status'; fields: Record<string, string>;
  signature: string | undefined; sendKey?: string
}) => {
  z.string().uuid().parse(input.senderId)
  if (input.sendKey) z.string().uuid().parse(input.sendKey)
  if (input.kind === 'inbound' && input.sendKey) throw new WhatsAppConnectError('CALLBACK_INVALID', 400)
  const sender = await runtime.prisma.commsWhatsAppSender.findUnique({ where: { id: input.senderId },
    include: { business: true } })
  if (!sender?.createAttemptedAt || !sender.business.accountSid || !sender.business.authTokenCiphertext
    || sender.business.parentAccountSid !== runtime.provider.parentAccountSid) {
    throw new WhatsAppConnectError('CALLBACK_SENDER_UNKNOWN', 404)
  }
  const callback = whatsappSenderCallbacks(runtime.publicOrigin, sender.id)
  const url = input.kind === 'inbound' ? callback.inboundUrl
    : callback.statusUrl + (input.sendKey ? `?send=${input.sendKey}` : '')
  const authToken = openSecret(runtime.encryption, sender.business.authTokenCiphertext,
    AT_REST_SECRET_PURPOSE.commsWhatsAppCredential)
  if (!verifyTwilioWebhook({ publicUrl: url, fields: input.fields, authToken, signature: input.signature })) {
    throw new WhatsAppConnectError('SIGNATURE_INVALID', 403)
  }
  const event = (input.kind === 'inbound' ? Inbound : Delivery).parse(input.fields)
  if (event.AccountSid !== sender.business.accountSid
    || (input.kind === 'inbound' && Inbound.parse(input.fields).To !== `whatsapp:${sender.phoneNumber}`)) {
    throw new WhatsAppConnectError('CALLBACK_BINDING_MISMATCH', 403)
  }
  const kind = input.kind === 'inbound' ? 'inbound' : `delivery:${Delivery.parse(input.fields).MessageStatus}`
  const notificationKey = input.sendKey?.toLowerCase() ?? 'sender'
  return runtime.prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`whatsapp:${event.AccountSid}:${event.MessageSid}`}))`
    const existing = await tx.commsWhatsAppReceipt.findUnique({ where: { accountSid_messageSid_kind_notificationKey: {
      accountSid: event.AccountSid, messageSid: event.MessageSid, kind, notificationKey,
    } } })
    if (existing) {
      if (existing.senderId !== sender.id) {
        throw new WhatsAppConnectError('CALLBACK_BINDING_MISMATCH', 403)
      }
      return existing.id
    }
    const receipt = await tx.commsWhatsAppReceipt.create({ data: {
      organizationId: sender.organizationId, teamId: sender.teamId, senderId: sender.id,
      accountSid: event.AccountSid, messageSid: event.MessageSid, kind, fields: input.fields,
      sendKey: input.sendKey, notificationKey,
    } })
    await enqueueQueueJob(tx, { topic: WHATSAPP_RECEIPT_TOPIC, payload: { receiptId: receipt.id },
      idempotencyKey: `whatsapp-receipt:${receipt.id}`, maxAttempts: 24 })
    return receipt.id
  })
}
