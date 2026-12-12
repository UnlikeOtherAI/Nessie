import { assertExternalReplyDelivery, queuedSignatureInlineImages } from './external-reply.js'
import { assertQueuedEmailReceiptAdmission } from './send-admission.js'
import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import {
  buildOutboundMime,
  replySubject,
  type AgentMailConfig,
  type AgentMailTransport,
} from '@nessie/agent-mail'
import { assertMailboxExecutionAuthority } from './authority.js'
import { recordConnectorUsage, QueueRetryAfterError, EmailAttachmentError } from '@nessie/runtime'
import { HostedEmailSourceBindingSchema, type UoaSessionIdentity } from '@nessie/schemas'
import { allowMailboxCorrespondents, loadSignatureInlineImages, resolveMailboxSenderName } from '@nessie/team-admin'
import type { EmailAttachment, FileService } from '@nessie/runtime'
import { outboundFileManifest, readOutboundFiles, resumeOutboundFiles, stageOutboundFiles } from './outbound-attachments.js'
import { enqueueQueueJob } from '../../queue.js'
import { AGENT_EMAIL_SEND_TOPIC } from '@nessie/schemas'

/**
 * Outbound send — crash-safe by construction.
 *
 * The dangerous window is between SES accepting a message and us recording
 * that it did. A naive retry there sends the same mail twice, which is not
 * recoverable: the recipient has both copies. So the row is written `queued`
 * first, dispatch claims it with a conditional `queued → sending` update, and a
 * worker death after the SES call leaves `sending`, which resolves to
 * `delivery_unknown` and is **never** replayed. The generated `Message-ID` is
 * persisted with the queued row, so a legitimate retry of a call that provably
 * did not reach SES reuses one identity rather than minting a second.
 */

export type OutboundDeps = {
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  prisma: PrismaClient
  transport: AgentMailTransport
  config: AgentMailConfig
  files?: FileService
}

export type QueueOutboundInput = {
  /**
   * `{runId}:{toolCallId}` — the tool call this send belongs to. A replayed run
   * re-issues the same call, and without this each replay would insert another
   * queued row: two rows claim independently and the recipient gets two copies.
   */
  sendKey: string
  mailboxId: string
  organizationId: string
  uoaIdentity?: UoaSessionIdentity
  conversationId?: string | null
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject?: string | null
  text: string
  /** The HTML alternative, frozen with `text` when the company signature was appended. */
  html?: string | null
  runId?: string | null
  sendContext?: Prisma.InputJsonValue
  approvalId?: string | null
  beforePrepare?: () => Promise<void>
  /** Platform admission hook; consumes an exact approval and source fence in the send transaction. */
  prepare?: (tx: Prisma.TransactionClient) => Promise<void>
  onQueued?: (tx: Prisma.TransactionClient,
    queued: { id: string; conversationId: string; rfcMessageId: string }) => Promise<void>
  attachments?: EmailAttachment[]
}

export class SuppressedRecipientError extends Error {
  constructor(readonly addresses: string[]) {
    super(
      `Refused: ${addresses.join(', ')} previously hard-bounced or reported this deployment `
      + 'as spam. Sending again would damage delivery for every mailbox here.',
    )
    this.name = 'SuppressedRecipientError'
  }
}

export class SendRateLimitedError extends Error {
  constructor(readonly limit: number) {
    super(`This mailbox has already sent ${limit} messages in the last hour.`)
    this.name = 'SendRateLimitedError'
  }
}

/**
 * Refuse before anything is written. Suppression is deployment-wide because SES
 * reputation is per account — one organisation's bounces are every
 * organisation's deliverability.
 */
export const assertRecipientsSendable = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  recipients: string[],
): Promise<void> => {
  const suppressed = await prisma.operationReceipt.findMany({
    select: { operationKey: true },
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SUPPRESSION,
      scopeId: 'global',
      operationKey: { in: recipients.map((address) => address.toLowerCase()) },
    },
  })
  if (suppressed.length > 0) {
    throw new SuppressedRecipientError(suppressed.map((row) => row.operationKey))
  }
}

export const assertWithinSendRate = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  mailboxId: string,
  limit: number,
): Promise<void> => {
  const since = new Date(Date.now() - 60 * 60 * 1000)
  const sent = await prisma.emailMessage.count({
    where: {
      createdAt: { gte: since },
      direction: 'outbound',
      mailboxId,
    },
  })
  if (sent >= limit) throw new SendRateLimitedError(limit)
}

/**
 * Write the outbound row as `queued` and return it. Threading headers come from
 * the conversation's newest inbound message so the recipient's client threads
 * the reply where they expect it.
 */
export const queueOutboundEmail = async (
  deps: OutboundDeps,
  input: QueueOutboundInput,
): Promise<{ id: string; conversationId: string; rfcMessageId: string }> => {
  // An already-queued send for this exact tool call is the send, not a second
  // one. Checked before the transaction so a replay costs one indexed read.
  const existing = await deps.prisma.emailMessage.findUnique({
    select: { conversationId: true, id: true, rfcMessageId: true, outboundAttachments: true },
    where: { sendKey: input.sendKey },
  })
  if (existing) {
    const hasStoredFiles = Array.isArray(existing.outboundAttachments) && existing.outboundAttachments.length > 0
    if (input.attachments?.length || hasStoredFiles) {
      await stageOutboundFiles(deps, existing.id, input.attachments ?? [])
    }
    return existing
  }

  const mailbox = await deps.prisma.agentMailbox.findFirst({
    where: { id: input.mailboxId, organizationId: input.organizationId, retiredAt: null,
      enabled: true, canSend: true, status: 'active', deletedAt: null },
  })
  if (!mailbox) throw new Error('Mailbox not found.')
  await assertMailboxExecutionAuthority(deps.prisma, mailbox, deps)
  // Recipients read `{agent name} - {team name}`; both names are current, never a stored copy.
  const fromName = await resolveMailboxSenderName(deps.prisma, { ...mailbox, uoaIdentity: input.uoaIdentity },
    { assuranceResolver: deps.humanAuthorityAdmission?.assuranceResolver })
  await input.beforePrepare?.()

  const rfcMessageId = `${randomUUID()}@${deps.config.domain}`

  const queued = await deps.prisma.$transaction(async (tx) => {
    const current = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM agent_mailboxes WHERE id = ${mailbox.id}::uuid AND enabled = true AND can_send = true
        AND status = 'active' AND retired_at IS NULL AND deleted_at IS NULL FOR UPDATE
    `)
    if (!current.length) throw new Error('Mailbox sending disabled.')
    // The refusals live INSIDE the write, not beside it. Exported helpers that
    // every caller must remember to call are helpers every caller can forget;
    // and counting outside the transaction let two concurrent runs both read
    // "29 sent" and both send.
    await assertRecipientsSendable(tx, [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])])
    await assertWithinSendRate(tx, mailbox.id, deps.config.maxSendsPerHour)
    await input.prepare?.(tx)

    const { conversationId, subject, inReplyTo, references } = await resolveOutboundThread(
      tx,
      input,
      mailbox,
    )

    const created = await tx.emailMessage.create({
      data: {
        approvalId: input.approvalId ?? null,
        sendContext: input.sendContext ?? Prisma.DbNull,
        bccAddresses: input.bcc ?? [],
        ccAddresses: input.cc ?? [],
        conversationId,
        deliveryState: input.attachments?.length ? null : 'queued',
        outboundAttachments: outboundFileManifest(input.attachments),
        direction: 'outbound',
        folder: 'sent',
        envelopeRecipients: [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])],
        fromAddress: mailbox.address,
        fromName,
        inReplyTo,
        mailboxId: mailbox.id,
        occurredAt: new Date(),
        organizationId: input.organizationId,
        referencesIds: references,
        rfcMessageId,
        sendKey: input.sendKey,
        sentByRunId: input.runId ?? null,
        snippet: input.text.replace(/\s+/g, ' ').trim().slice(0, 240),
        subject,
        textBody: input.text,
        htmlBody: input.html ?? null,
        toAddresses: input.to,
      },
      select: { id: true },
    })

    await tx.emailConversation.update({
      data: { lastMessageAt: new Date(), messageCount: { increment: 1 } },
      where: { id: conversationId },
    })
    // A person reviewed and sent this exact email, so its recipients may answer it.
    await allowMailboxCorrespondents(tx, { mailboxId: mailbox.id,
      recipients: [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])] })
    const queued = { conversationId, id: created.id, rfcMessageId }
    if (input.onQueued) await input.onQueued(tx, queued)
    else await enqueueQueueJob(tx, { idempotencyKey: `agent-email:send:${created.id}`,
      payload: { emailMessageId: created.id, organizationId: input.organizationId }, topic: AGENT_EMAIL_SEND_TOPIC })
    return queued
  }).catch(async (error) => {
    // Two workers racing the same tool call: the unique index decides, and the
    // loser adopts the winner's row rather than minting a second message.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const raced = await deps.prisma.emailMessage.findUnique({
        select: { conversationId: true, id: true, rfcMessageId: true },
        where: { sendKey: input.sendKey },
      })
      if (raced) return raced
    }
    throw error
  })
  if (input.attachments?.length) await stageOutboundFiles(deps, queued.id, input.attachments)
  return queued
}

const resolveOutboundThread = async (
  tx: Prisma.TransactionClient,
  input: QueueOutboundInput,
  mailbox: { channelId: string; id: string },
): Promise<{
  conversationId: string
  subject: string
  inReplyTo: string | null
  references: string[]
}> => {
  const frozen = input.sendContext && typeof input.sendContext === 'object' && !Array.isArray(input.sendContext)
    && 'frozenEmailSend' in input.sendContext
    ? HostedEmailSourceBindingSchema.parse(input.sendContext.frozenEmailSend) : null
  if (frozen && (frozen.mailboxId !== mailbox.id || frozen.conversationId !== input.conversationId)) {
    throw new Error('Frozen email reply does not match its mailbox conversation.')
  }
  if (input.conversationId) {
    const conversation = await tx.emailConversation.findFirst({
      select: { id: true, subject: true },
      where: { id: input.conversationId, mailboxId: mailbox.id },
    })
    if (conversation) {
      const newest = await tx.emailMessage.findFirst({
        orderBy: { occurredAt: 'desc' },
        select: { referencesIds: true, rfcMessageId: true },
        where: { conversationId: conversation.id, direction: 'inbound', folder: 'inbox', deletedAt: null,
          ...(frozen?.sourceMessageId ? { id: frozen.sourceMessageId } : {}) },
      })
      if (frozen?.sourceMessageId && !newest) throw new Error('Frozen email reply source is unavailable.')
      const priorReferences = Array.isArray(newest?.referencesIds)
        ? (newest?.referencesIds as string[])
        : []
      return {
        conversationId: conversation.id,
        inReplyTo: newest?.rfcMessageId ?? null,
        references: newest?.rfcMessageId
          ? [...priorReferences, newest.rfcMessageId].slice(-20)
          : priorReferences,
        subject: input.subject?.trim() || replySubject(conversation.subject),
      }
    }
  }

  if (frozen?.sourceMessageId) throw new Error('Frozen email reply conversation is unavailable.')

  // A new outbound conversation gets its own thread, so the correspondence is
  // visible in the mailbox channel exactly like an inbound one.
  const subject = input.subject?.trim() || '(no subject)'
  const thread = await tx.thread.create({
    data: { channelId: mailbox.channelId, title: subject },
    select: { id: true },
  })
  const conversation = await tx.emailConversation.create({
    data: {
      lastMessageAt: new Date(),
      mailboxId: mailbox.id,
      messageCount: 0,
      organizationId: input.organizationId,
      participants: [...new Set([...input.to, ...(input.cc ?? [])])],
      subject,
      threadId: thread.id,
    },
    select: { id: true },
  })
  return { conversationId: conversation.id, inReplyTo: null, references: [], subject }
}

export type DispatchResult =
  | { status: 'sent'; sesMessageId: string }
  | { status: 'already_claimed' }
  | { status: 'unknown' }

/**
 * Claim the queued row and hand it to SES. Exactly one caller can win the
 * `queued → sending` update, so a duplicate dispatch is impossible; an
 * ambiguous SES outcome parks at `delivery_unknown` for a person to judge
 * rather than being retried into a duplicate send.
 */
export const dispatchQueuedEmail = async (
  deps: OutboundDeps,
  emailMessageId: string,
): Promise<DispatchResult> => {
  const preparing = await deps.prisma.emailMessage.findFirst({ where: { id: emailMessageId,
    direction: 'outbound', deliveryState: null }, include: { mailbox: true } })
  if (preparing) {
    try {
      await assertMailboxExecutionAuthority(deps.prisma, preparing.mailbox, deps)
      await assertQueuedEmailReceiptAdmission(deps.prisma, preparing)
      await assertExternalReplyDelivery(deps.prisma, preparing, deps)
    } catch (error) {
      if (error instanceof QueueRetryAfterError) {
        throw new QueueRetryAfterError('Email preparation authority is unavailable.', 20_000, { cause: error })
      }
      await deps.prisma.emailMessage.updateMany({ where: { id: emailMessageId, deliveryState: null },
        data: { deliveryState: 'cancelled' } })
      return { status: 'already_claimed' }
    }
    try { await resumeOutboundFiles(deps, preparing) }
    catch (error) {
      if (error instanceof EmailAttachmentError) {
        await deps.prisma.emailMessage.updateMany({ where: { id: emailMessageId, deliveryState: null },
          data: { deliveryState: 'cancelled' } })
        return { status: 'already_claimed' }
      }
      throw new QueueRetryAfterError('Email attachment preparation will retry.', 20_000, { cause: error })
    }
  }
  const claimed = await deps.prisma.emailMessage.updateMany({
    data: { deliveryState: 'sending' },
    where: { deliveryState: 'queued', id: emailMessageId, mailbox: { enabled: true, canSend: true,
      status: 'active', retiredAt: null, deletedAt: null, agent: { deletedAt: null } } },
  })
  if (claimed.count === 0) return { status: 'already_claimed' }

  const message = await deps.prisma.emailMessage.findUnique({
    select: {
      id: true,
      mailboxId: true,
      approvalId: true,
      sendContext: true,
      bccAddresses: true,
      ccAddresses: true,
      conversationId: true,
      fromAddress: true,
      fromName: true,
      inReplyTo: true,
      mailbox: true,
      organizationId: true,
      outboundAttachments: true,
      referencesIds: true,
      rfcMessageId: true,
      sentByRunId: true,
      subject: true,
      textBody: true,
      htmlBody: true,
      toAddresses: true,
    },
    where: { id: emailMessageId },
  })
  if (!message) return { status: 'already_claimed' }

  const asList = (value: Prisma.JsonValue): string[] =>
    Array.isArray(value) ? (value as string[]) : []
  const to = asList(message.toAddresses)
  const cc = asList(message.ccAddresses)
  const bcc = asList(message.bccAddresses)

  let submitted = false
  try {
    const current = await deps.prisma.agentMailbox.findFirst({ where: {
      id: message.mailbox.id, enabled: true, canSend: true, status: 'active', retiredAt: null,
      deletedAt: null, agent: { deletedAt: null },
    }, select: { id: true } })
    if (!current) {
      await deps.prisma.emailMessage.updateMany({ where: { id: emailMessageId, deliveryState: 'sending' },
        data: { deliveryState: 'cancelled' } })
      return { status: 'already_claimed' }
    }
    await assertMailboxExecutionAuthority(deps.prisma, message.mailbox, deps)
    await assertQueuedEmailReceiptAdmission(deps.prisma, message)
    await assertRecipientsSendable(deps.prisma, [...to, ...cc, ...bcc])
    await assertExternalReplyDelivery(deps.prisma, message, deps)

    // The frozen HTML names its signature pictures by cid; their bytes are read now, from immutable attachments.
    const inlineImages = await loadSignatureInlineImages(deps.files, { organizationId: message.organizationId,
      html: message.htmlBody ?? undefined, db: deps.prisma, images: queuedSignatureInlineImages(message.sendContext) })
    const raw = buildOutboundMime({
      attachments: await readOutboundFiles(deps, message),
      bcc,
      cc,
      fromAddress: message.fromAddress,
      fromName: message.fromName,
      inReplyTo: message.inReplyTo,
      messageId: message.rfcMessageId,
      references: asList(message.referencesIds),
      subject: message.subject,
      text: message.textBody,
      ...(message.htmlBody ? { html: message.htmlBody } : {}),
      ...(inlineImages.length ? { inlineImages } : {}),
      to,
    })
    await assertExternalReplyDelivery(deps.prisma, message, deps)
    if (!await deps.prisma.agentMailbox.count({ where: { id: message.mailboxId, enabled: true, canSend: true,
      status: 'active', retiredAt: null, deletedAt: null, agent: { deletedAt: null } } })) {
      throw new Error('Mailbox sending disabled.')
    }
    await assertMailboxExecutionAuthority(deps.prisma, message.mailbox, deps)
    submitted = true
    const { sesMessageId } = await deps.transport.sendRaw({
      destinations: [...to, ...cc, ...bcc],
      fromAddress: message.fromAddress,
      rawMessage: raw,
    })
    await deps.prisma.emailMessage.update({
      data: { deliveryState: 'sent', sesMessageId },
      where: { id: emailMessageId },
    })
    await recordConnectorUsage(deps.prisma, {
      attribution: {
        actorId: message.mailbox.agentId,
        actorType: 'agent',
        agentId: message.mailbox.agentId,
        channelId: message.mailbox.channelId,
        organizationId: message.organizationId,
        runId: message.sentByRunId,
      },
      event: {
        calls: 1,
        connectorType: 'email',
        operation: 'send',
        success: true,
        target: message.fromAddress,
        unitType: 'recipients',
        units: to.length + cc.length + bcc.length,
      },
    })
    return { sesMessageId, status: 'sent' }
  } catch (error) {
    if (!submitted) {
      if (error instanceof QueueRetryAfterError) {
        await deps.prisma.emailMessage.updateMany({ where: { id: emailMessageId, deliveryState: 'sending' },
          data: { deliveryState: 'queued' } })
        throw error
      }
      await deps.prisma.emailMessage.updateMany({ where: { id: emailMessageId, deliveryState: 'sending' },
        data: { deliveryState: 'cancelled' } })
      return { status: 'already_claimed' }
    }
    // SES may or may not have accepted. Park it: a person can see the state and
    // decide, which is strictly better than silently sending twice.
    await deps.prisma.emailMessage.update({
      data: { deliveryState: 'delivery_unknown' },
      where: { id: emailMessageId },
    })
    console.error('[agent-email.outbound] send outcome unknown', { emailMessageId, error })
    return { status: 'unknown' }
  }
}
