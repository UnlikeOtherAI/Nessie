import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  INBOUND_MAILBOX_HOURLY_HARD_CAP,
  INBOUND_MAILBOX_HOURLY_LIMIT,
  INBOUND_SENDER_HOURLY_LIMIT,
  InboundObjectTooLargeError,
  parseInboundEmail,
  resolveInboundThreading,
  authenticatedSender,
  inboundSpamReason,
  normalizeSender,
  type AgentMailConfig,
  type AgentMailTransport,
  type ParsedEmail,
  type SesInboundReceipt,
} from '@nessie/agent-mail'
import type { FileService, PgRealtimeTransport } from '@nessie/runtime'
import { recordConnectorUsage } from '@nessie/runtime'
import { matchMailboxSender, resolveMailboxByAddress } from '@nessie/team-admin'

import {
  inboundClaimKey,
  storeInboundAttachments,
  storeOversizeStub,
  type ResolvedMailbox,
} from './inbound-storage.js'

/**
 * Inbound email → stored message → (maybe) a run.
 *
 * Three properties this file exists to hold:
 *
 *  1. **Routing is the envelope, never the headers.** SES tells us who the
 *     message was actually delivered to; MIME `To:`/`Cc:` are written by the
 *     sender, omit Bcc destinations entirely, and can name another tenant's
 *     mailbox.
 *  2. **Delivery is claimed exactly once.** SES and SNS both retry. The claim
 *     is a conditional insert on the receipt id, and the wake happens in the
 *     same transaction — persist-and-wake is one decision, so a retry can
 *     never produce a second run for one message.
 *  3. Spam is placed before provider work: SES verdicts, the mailbox's blocked
 *     senders and its receiving rate limits are all structural and free.
 *     Everything else waits in `screening`, unread by anyone, for the
 *     sender and Jev checks in `screening.ts`; nothing here wakes an agent.
 */

export type InboundEmailDeps = {
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission
  prisma: PrismaClient
  realtimeTransport: PgRealtimeTransport
  files: FileService
  transport: AgentMailTransport
  config: AgentMailConfig
}

export type InboundOutcome =
  | { status: 'delivered'; emailMessageId: string; woke: boolean }
  | { status: 'duplicate' }
  | { status: 'no_mailbox' }
  | { status: 'too_large' }
  | { status: 'missing_object' }
  | { status: 'rate_limited' }

/**
 * One receipt can name several of our addresses (a catch-all delivery, or a
 * message addressed to two agents). Each mailbox gets its own stored message
 * and its own decision, deterministically, in address order.
 */
export const processInboundReceipt = async (
  deps: InboundEmailDeps,
  receipt: SesInboundReceipt,
): Promise<InboundOutcome[]> => {
  const recipients = [...receipt.envelopeRecipients].sort()
  const mailboxes = []
  for (const address of recipients) {
    const mailbox = await resolveMailboxByAddress(deps.prisma, address)
    if (mailbox) mailboxes.push(mailbox)
  }
  if (mailboxes.length === 0) {
    // An unknown local part is dropped. Deliberately no bounce is generated:
    // replying to unroutable mail is how a deployment becomes a backscatter
    // source.
    return [{ status: 'no_mailbox' }]
  }

  if (!receipt.s3ObjectKey) return [{ status: 'missing_object' }]

  const head = await deps.transport.headInboundObject(receipt.s3ObjectKey)
  if (!head) return [{ status: 'missing_object' }]
  if (head.contentLength > deps.config.maxInboundBytes) {
    // Size is checked before the body is streamed, so an oversized message
    // cannot exhaust worker memory to be rejected.
    const outcomes: InboundOutcome[] = []
    for (const mailbox of mailboxes) {
      await storeOversizeStub(deps, receipt, mailbox, head.contentLength)
      outcomes.push({ status: 'too_large' })
    }
    return outcomes
  }

  const raw = await deps.transport.getInboundObject(receipt.s3ObjectKey)
  const parsed = await parseInboundEmail(raw, { envelopeFrom: receipt.envelopeFrom })

  const outcomes: InboundOutcome[] = []
  for (const mailbox of mailboxes) {
    outcomes.push(await deliverToMailbox(deps, receipt, parsed, mailbox))
  }
  return outcomes
}

/**
 * When the message says it was sent.
 *
 * The MIME `Date:` header is written by the sender, and it decides sort order
 * in the mailbox — so unclamped it lets a stranger pin their mail to the top of
 * somebody's inbox forever, or bury it below the fold. The SES receipt time is
 * the one timestamp we observed ourselves, so the header is honoured only when
 * it is plausible relative to it: a little ahead (clock drift) and not
 * implausibly behind.
 */
const MAX_DATE_AHEAD_MS = 5 * 60 * 1000
const MAX_DATE_BEHIND_MS = 30 * 24 * 60 * 60 * 1000

const resolveOccurredAt = (claimed: Date | null, receivedAt: string): Date => {
  const received = new Date(receivedAt)
  if (!claimed || Number.isNaN(claimed.getTime())) return received
  const skew = claimed.getTime() - received.getTime()
  if (skew > MAX_DATE_AHEAD_MS || -skew > MAX_DATE_BEHIND_MS) return received
  return claimed
}

const deliverToMailbox = async (
  deps: InboundEmailDeps,
  receipt: SesInboundReceipt,
  parsed: ParsedEmail,
  mailbox: ResolvedMailbox,
): Promise<InboundOutcome> => {
  const sender = normalizeSender(parsed.fromAddress ?? 'unknown@invalid')
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000)
  const [rules, fromSender, toMailbox] = await Promise.all([
    matchMailboxSender(deps.prisma, { mailboxId: mailbox.id, sender }),
    deps.prisma.emailMessage.count({ where: { mailboxId: mailbox.id, fromAddress: sender,
      createdAt: { gte: hourAgo }, direction: 'inbound' } }),
    deps.prisma.emailMessage.count({ where: { mailboxId: mailbox.id, createdAt: { gte: hourAgo },
      direction: 'inbound' } }),
  ])
  // A flood past the hard cap is not stored at all; below it, excess waits in Spam.
  if (toMailbox >= INBOUND_MAILBOX_HOURLY_HARD_CAP) return { status: 'rate_limited' }
  const trusted = authenticatedSender(receipt.verdicts) && rules.allowed
  const spamReason = inboundSpamReason(receipt.verdicts, trusted)
    ?? (rules.blocked ? 'blocked_sender' : null)
    ?? (fromSender >= INBOUND_SENDER_HOURLY_LIMIT || toMailbox >= INBOUND_MAILBOX_HOURLY_LIMIT ? 'rate_limited' : null)
  const spamAt = spamReason ? new Date() : null

  const occurredAt = resolveOccurredAt(parsed.date, receipt.receivedAt)
  const conversationId = await resolveConversation(deps.prisma, mailbox, parsed, receipt)

  let created: { emailMessageId: string; threadId: string; runId: string | null } | null = null
  try {
    created = await deps.prisma.$transaction(async (tx) => {
      const conversation = await upsertConversation(tx, mailbox, parsed, receipt, conversationId)

      // The claim. A retried SNS delivery collides here and the whole
      // transaction — message, chat reference, run — rolls back as one.
      const emailMessage = await tx.emailMessage.create({
        data: {
          authResults: receipt.verdicts as Prisma.InputJsonValue,
          bccAddresses: [],
          ccAddresses: parsed.ccAddresses,
          classification: parsed.classification,
          conversationId: conversation.id,
          direction: 'inbound',
          folder: spamReason ? 'spam' : 'screening',
          spamReason,
          spamPlacedAt: spamAt,
          spamExpiresAt: spamAt ? new Date(spamAt.getTime() + 7 * 24 * 60 * 60 * 1000) : null,
          envelopeRecipients: receipt.envelopeRecipients,
          fromAddress: sender,
          fromName: parsed.fromName,
          htmlBody: parsed.htmlBody,
          inReplyTo: parsed.inReplyTo,
          mailboxId: mailbox.id,
          occurredAt,
          organizationId: mailbox.organizationId,
          receiptId: inboundClaimKey(receipt.sesMessageId, mailbox.id),
          referencesIds: parsed.references,
          replyToAddress: parsed.replyToAddress,
          rfcMessageId: parsed.rfcMessageId ?? `no-message-id-${randomUUID()}@invalid`,
          s3ObjectKey: receipt.s3ObjectKey,
          snippet: parsed.snippet,
          subject: parsed.subject,
          textBody: parsed.textBody,
          toAddresses: parsed.toAddresses,
        },
        select: { id: true },
      })

      await tx.emailConversation.update({
        data: {
          lastMessageAt: occurredAt,
          messageCount: { increment: 1 },
        },
        where: { id: conversation.id },
      })

      if (!spamReason) {
        await tx.emailMessageProcessing.create({
          data: {
            messageId: emailMessage.id,
            screenState: 'pending',
            admissionState: parsed.classification === 'dsn' ? 'skipped' : 'pending',
          },
        })
      }
      const runId = null

      return { emailMessageId: emailMessage.id, runId, threadId: conversation.threadId }
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      // Already delivered: the retry loses the claim and changes nothing.
      return { status: 'duplicate' }
    }
    throw error
  }

  // Attachments are stored after the claim commits: a duplicate delivery must
  // not double-store bytes, and a storage failure must not lose the message.
  await storeInboundAttachments(deps, mailbox, created.emailMessageId, parsed)

  await recordConnectorUsage(deps.prisma, {
    attribution: {
      actorId: mailbox.agentId,
      actorType: 'service',
      agentId: mailbox.agentId,
      channelId: mailbox.channelId,
      organizationId: mailbox.organizationId,
      systemComponent: 'agent-email.inbound',
      threadId: created.threadId,
    },
    event: {
      calls: 1,
      connectorType: 'email',
      metadata: { classification: parsed.classification, woke: false },
      operation: 'receive',
      success: true,
      target: mailbox.address,
      unitType: 'messages',
      units: 1,
    },
  })

  return { emailMessageId: created.emailMessageId, status: 'delivered', woke: false }
}

/**
 * Which conversation this message joins. Read outside the write transaction so
 * the candidate scan does not hold row locks; a race here at worst starts a
 * second conversation, which is recoverable, whereas a lock-order inversion in
 * the claim path is not.
 */
const resolveConversation = async (
  prisma: PrismaClient,
  mailbox: ResolvedMailbox,
  parsed: ParsedEmail,
  receipt: SesInboundReceipt,
): Promise<string | null> => {
  const lookupIds = [parsed.inReplyTo, ...parsed.references].filter(
    (id): id is string => Boolean(id),
  )
  if (lookupIds.length === 0) return null
  void receipt

  const candidates = await prisma.emailMessage.findMany({
    select: { conversationId: true, occurredAt: true, rfcMessageId: true },
    where: { mailboxId: mailbox.id, rfcMessageId: { in: lookupIds } },
    orderBy: { occurredAt: 'asc' },
  })
  const decision = resolveInboundThreading({
    candidates: candidates.map((row) => ({
      conversationId: row.conversationId,
      rfcMessageId: row.rfcMessageId,
    })),
    inReplyTo: parsed.inReplyTo,
    references: parsed.references,
  })
  return decision.kind === 'existing' ? decision.conversationId : null
}

const upsertConversation = async (
  tx: Prisma.TransactionClient,
  mailbox: ResolvedMailbox,
  parsed: ParsedEmail,
  receipt: SesInboundReceipt,
  conversationId: string | null,
): Promise<{ id: string; threadId: string }> => {
  if (conversationId) {
    const existing = await tx.emailConversation.findFirst({
      select: { id: true, threadId: true },
      where: { id: conversationId, mailboxId: mailbox.id },
    })
    if (existing) return existing
  }

  // A new conversation gets its own thread in the mailbox's backing channel —
  // that thread is where the run reports and any approval gate will live.
  const thread = await tx.thread.create({
    data: { channelId: mailbox.channelId, title: parsed.subject },
    select: { id: true },
  })
  const participants = [
    parsed.fromAddress,
    ...parsed.toAddresses,
    ...parsed.ccAddresses,
  ].filter((address): address is string => Boolean(address))

  return tx.emailConversation.create({
    data: {
      lastMessageAt: resolveOccurredAt(parsed.date, receipt.receivedAt),
      mailboxId: mailbox.id,
      messageCount: 0,
      organizationId: mailbox.organizationId,
      participants: [...new Set(participants)],
      subject: parsed.subject,
      threadId: thread.id,
    },
    select: { id: true, threadId: true },
  })
}

export { InboundObjectTooLargeError }
