import { PERSONAL_SMS_REPLY_TOPIC, personalSmsScope } from './personal-sms-scope.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { enqueueQueueJob } from '@nessie/db'
import { commsAttachmentKindOfMime, pendingCommsAttachments } from '@nessie/schemas'
import { storeCommsInboundMessage } from './comms-inbound-message.js'
import { smsInboundMedia } from './sms-provider-media.js'
import { SMS_INBOUND_FINANCIAL_TOPIC } from './sms-financial-recovery.js'
import type { CommsAgentArrival } from './comms-meta-intake.js'
import { settleSmsProviderStatus } from './sms-delivery-settlement.js'
import { resolveContactIdentity } from './comms-contact-identity.js'
import { SmsInboundWebhook, SmsDeliveryWebhook } from './sms-provider-webhook.js'
import { SmsE164 } from './sms-provider-request.js'
import { queueCommsCrmSuggestionReview } from './comms-crm-suggestion-queue.js'
import { storePersonalSmsInboxReceipt } from './personal-sms-inbox.js'
import { queueSmsStopConsent } from './sms-stop-consent.js'

export const processSmsReceipt = async (prisma: PrismaClient, input: {
  receiptId: string
  /** Replay only the inbox projection; never replay admission, opt-out changes or automatic replies. */
  recoverInbox?: boolean
  onEligibleInbound?: (tx: Prisma.TransactionClient, arrival: CommsAgentArrival) => Promise<void>
}): Promise<void> => {
  const initial = await prisma.smsReceipt.findUnique({ where: { id: input.receiptId },
    include: { allocation: { include: { endpoint: true } } },
  })
  if (!initial || (initial.processedAt && !input.recoverInbox)) return
  if (!initial.allocation) {
    await prisma.smsReceipt.update({ where: { id: initial.id }, data: { processedAt: new Date() } })
    return
  }
  const endpointId = initial.allocation.endpointId
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpointId}))`
    const receipt = await tx.smsReceipt.findUniqueOrThrow({ where: { id: input.receiptId },
      include: { allocation: { include: { endpoint: true } } },
    })
    if ((receipt.processedAt && !input.recoverInbox) || !receipt.allocation) return
    if (receipt.kind === 'inbound') {
      const event = SmsInboundWebhook.parse(receipt.fields)
      const occurredAt = new Date(z.object({ nessieOccurredAt: z.string().datetime() }).parse(
        receipt.fields).nessieOccurredAt)
      const allocation = receipt.allocation
      if (!input.recoverInbox && (event.OptOutType === 'STOP' || (event.OptOutType === 'START' && !allocation.endedAt))) {
        await tx.smsOptOut.upsert({ where: { numberId_address: { numberId: allocation.numberId, address: event.From } },
          create: { numberId: allocation.numberId, address: event.From, optedOut: event.OptOutType === 'STOP' },
          update: { optedOut: event.OptOutType === 'STOP' },
        })
        // A team number's STOP also declines marketing in the CRM, so it covers email (docs/standards/outreach.md).
        if (event.OptOutType === 'STOP' && !allocation.personalOwnerSub) {
          await queueSmsStopConsent(tx, { at: occurredAt, number: event.From,
            organizationId: allocation.endpoint.organizationId, teamId: allocation.endpoint.teamId })
        }
      }
      const recovered = input.recoverInbox || (receipt.fields as Record<string, unknown>).nessieRecovered === 'true'
      const phoneSender = SmsE164.safeParse(event.From).success
      if (phoneSender && personalSmsScope(receipt, allocation) && !recovered) {
        if (!event.OptOutType) {
          await enqueueQueueJob(tx, { topic: PERSONAL_SMS_REPLY_TOPIC, payload: { receiptId: receipt.id },
            idempotencyKey: `personal-sms:${receipt.id}`, maxAttempts: 5 })
        }
        await enqueueQueueJob(tx, { topic: SMS_INBOUND_FINANCIAL_TOPIC, payload: { receiptId: receipt.id },
          idempotencyKey: `sms-inbound-financial:${receipt.id}`, maxAttempts: 24 })
        await tx.smsReceipt.update({ where: { id: receipt.id }, data: { processedAt: new Date() } })
        return
      }
      // Only UOA's MessageSid-bound, verified same-team verdict may wake the
      // Clients agent. A contact row is never sender authentication.
      const admissionReady = phoneSender && receipt.senderAdmissionStatus === 'admitted'
        && Boolean(receipt.senderSubject) && receipt.senderTokenVersion !== null
        && receipt.senderAccessScope === 'team_member'
        && receipt.personalOwnerSub === null && allocation.personalOwnerSub === null
        && !allocation.endedAt && allocation.endpoint.status === 'active'
      if (allocation.personalOwnerSub) {
        await storePersonalSmsInboxReceipt(tx, { receipt, allocation, event, occurredAt })
      }
      if (!admissionReady && !recovered) {
        if (receipt.senderAdmissionStatus === 'denied'
          && SmsE164.safeParse(event.From).success && receipt.personalOwnerSub === allocation.personalOwnerSub
          && !allocation.endedAt
          && allocation.endpoint.status === 'active' && !event.OptOutType
          && !recovered) {
          await enqueueQueueJob(tx, { topic: PERSONAL_SMS_REPLY_TOPIC, payload: { receiptId: receipt.id },
            idempotencyKey: `personal-sms:${receipt.id}`, maxAttempts: 5 })
        }
      }
      // Delivery belongs to the allocated recipient. Sender admission grants automation only.
      // A personal allocation must never leak into the team's Clients inbox.
      if (allocation.personalOwnerSub || receipt.personalOwnerSub !== allocation.personalOwnerSub || allocation.endedAt
        || !['active', 'read_only'].includes(allocation.endpoint.status)) {
        await enqueueQueueJob(tx, { topic: SMS_INBOUND_FINANCIAL_TOPIC, payload: { receiptId: receipt.id },
          idempotencyKey: `sms-inbound-financial:${receipt.id}`, maxAttempts: 24 })
        await tx.smsReceipt.update({ where: { id: receipt.id },
          data: { processedAt: receipt.processedAt ?? new Date() } })
        return
      }
      const identity = admissionReady ? await resolveContactIdentity(tx, allocation.endpoint,
        { provider: 'sms', number: event.From }, occurredAt)
        : null
      // An MMS's files are listed now and read by the attachment job, by the receipt's own fields.
      const attachments = pendingCommsAttachments(smsInboundMedia(receipt.fields as Record<string, unknown>, {
        accountSid: event.AccountSid, messageSid: event.MessageSid,
      }).map((media) => commsAttachmentKindOfMime(media?.contentType)))
      const stored = await storeCommsInboundMessage(tx, { endpointId,
        organizationId: allocation.endpoint.organizationId, address: event.From, identityId: identity?.id ?? null,
        providerMessageId: event.MessageSid, body: event.Body, occurredAt, attachments })
      if (stored.created) {
        if (admissionReady && !recovered) await queueCommsCrmSuggestionReview(tx, stored.messageId)
        // Queued intake remains private to its original allocation; a retired allocation never wakes a sender.
        if (admissionReady && !recovered && !event.OptOutType &&
          input.onEligibleInbound) {
          await input.onEligibleInbound(tx, { organizationId: allocation.endpoint.organizationId,
            endpointId, streamId: stored.streamId, conversationId: stored.conversationId, messageId: stored.messageId })
        }
      }
      await enqueueQueueJob(tx, { topic: SMS_INBOUND_FINANCIAL_TOPIC, payload: { receiptId: receipt.id },
        idempotencyKey: `sms-inbound-financial:${receipt.id}`, maxAttempts: 24 })
    } else {
      const event = SmsDeliveryWebhook.parse(receipt.fields)
      const fields = z.object({ nessieSendKey: z.string().uuid() }).parse(receipt.fields)
      const message = await tx.commsMessage.findUnique({ where: { clientRequestId: fields.nessieSendKey },
        include: { stream: true },
      })
      if (!message || message.stream?.endpointId !== endpointId
        || (message.providerMessageId && message.providerMessageId !== event.MessageSid)) {
        throw new Error('SMS_RECEIPT_CORRELATION_CHANGED')
      }
      await settleSmsProviderStatus(tx, { clientRequestId: fields.nessieSendKey,
        accountSid: event.AccountSid, messageSid: event.MessageSid, status: event.MessageStatus,
        errorCode: event.ErrorCode ? `TWILIO_${event.ErrorCode}` : null, at: receipt.receivedAt })
    }
    await tx.smsReceipt.update({ where: { id: receipt.id }, data: { processedAt: receipt.processedAt ?? new Date() } })
  })
}
