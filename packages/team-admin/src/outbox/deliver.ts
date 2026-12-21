import { OutboxChannelSchema } from '@nessie/schemas'
import { AppleReplyError, sendAppleBusinessReply } from '../apple-business-reply.js'
import { hasEmailBodyMedia } from '../email-body-media.js'
import { EmailMediaError, resolveEmailBodyMedia } from '../email-media.js'
import { checkEmailBodyMediaAvailability } from '../email-media-resolve.js'
import type { EmailDocumentLinks } from '../email-document-links.js'
import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { OUTBOX_LIMITS, type EmailMediaRefusal, type OutboxChannel, type OutboxFailure, type OutboxMessage } from '@nessie/schemas'

import { outboxPixelOrigin } from './pixel-origin.js'
import { startCommsEmailConversation } from '../comms-email-start.js'
import { CommsMailboxReplyError, sendOutboxMailboxReply } from '../comms-mailbox-reply.js'
import { sendCommsSmsReply } from '../comms-sms-reply.js'
import { recoverCommsReply } from '../comms-reply-recovery.js'
import { checkOutboxEmailRecipients, checkOutboxReply, checkReviewedRecipients, outboxReplyBinding } from './followup-transport.js'
import { sendCommsFirstSms } from '../comms-sms-start.js'
import type { ConnectedMailDeps } from '../connected-mail.js'
import { SmsDomainError } from '../sms-domain.js'
import type { SmsPrepaidAuthority } from '../sms-prepaid.js'
import { smsReplyDependencies } from '../sms-reply-readiness.js'
import type { CommsSmsRuntime } from '../sms-runtime.js'
import { OUTBOX_UNSCHEDULED } from './answers.js'
import { outboxEmailAddressingFor, outboxEmailRecipients } from './email-addressing.js'
import { OutboxError, type OutboxScope } from './errors.js'
import { outboxMessageFor } from './message.js'
import { lockOutboxItem, outboxSendableEndpoints, requireOutboxRevision, requireOutboxStatus } from './rows.js'

/**
 * Sending one item (docs/standards/clients-outbox.md → "Sending"): a claim
 * that writes a fresh send key under the item's lock, the channel's own
 * first-message sender under that key, and a settlement read from the
 * message the key left. A person's Send now and a scheduled send share all
 * three; only who the sender is asked to act as differs.
 *
 * Nothing is sent twice on a guess: a key with a message under it that has
 * not failed may have left, so the item is sent and its conversation's
 * delivery state tells the rest.
 */

type Tx = Prisma.TransactionClient

export type OutboxSendClaim = {
  followup?: ReturnType<typeof outboxReplyBinding>
  itemId: string
  sendKey: string
  organizationId: string
  teamId: string
  endpointId: string
  channel: OutboxChannel
  to: string
  recipients?: ReturnType<typeof outboxEmailRecipients>
  subject: string | null
  body: string
  /** Who it is sent as: the person pressing Send, or the one who scheduled it. */
  byUserId: string
  /** Set when the send is a scheduled one, so a passing fault can be tried again. */
  scheduledFor: Date | null
}

const claimOf = (row: { id: string; organizationId: string; teamId: string; endpointId: string; channel: string
  recipientAddress: string }, sendKey: string, words: { subject: string | null; body: string }, byUserId: string,
scheduledFor: Date | null): OutboxSendClaim => ({
  body: words.body, byUserId, channel: OutboxChannelSchema.parse(row.channel), endpointId: row.endpointId,
  itemId: row.id, organizationId: row.organizationId, scheduledFor, sendKey, subject: words.subject,
  teamId: row.teamId, to: row.recipientAddress,
})

/**
 * A person's Send now, on a message waiting for review or a scheduled one: the
 * words they saw become the item's, and a fresh key is written before any
 * sender is asked.
 */
export const claimOutboxItemForSend = async (
  tx: Tx, scope: OutboxScope, id: string, input: { expectedRevision: number; message: OutboxMessage },
): Promise<OutboxSendClaim> => {
  const row = await lockOutboxItem(tx, scope, id)
  requireOutboxStatus(row, ['to_review', 'scheduled'])
  requireOutboxRevision(row, input.expectedRevision)
  const words = outboxMessageFor(OutboxChannelSchema.parse(row.channel), input.message)
  const addressing = await outboxEmailAddressingFor(tx, scope, row, input.message)
  const endpointId = addressing?.emailSenderEndpointId ?? row.endpointId
  if (!(await outboxSendableEndpoints(tx, scope, [endpointId])).has(endpointId)) {
    throw new OutboxError('OUTBOX_SENDER_UNAVAILABLE', 'You cannot send from this channel')
  }
  const recipients = addressing && outboxEmailRecipients(addressing, row.recipientAddress)
  await checkReviewedRecipients(tx, row, scope.userId, endpointId, recipients)
  const sendKey = randomUUID()
  const emailMediaRequired = row.channel === 'email'
    && hasEmailBodyMedia(words.body)
  await tx.outboxItem.update({ where: { id }, data: { ...OUTBOX_UNSCHEDULED, ...addressing,
    contentAuthorId: scope.userId, contentAuthorKind: 'person', contentSession: null,
    ...(recipients ? { emailAddressingClaimKey: sendKey, emailTo: recipients.to.join(', '),
      emailCc: recipients.cc.join(', ') } : {}),
    ...(row.channel === 'apple_business' ? { appleReplyClaimKey: sendKey, deliveryReport: null } : {}),
    emailMediaRequired, emailMediaClaimKey: row.channel === 'email' ? sendKey : null,
    trackOpens: input.message.trackOpens ?? row.trackOpens, body: words.body, claimedAt: new Date(),
    failedAt: null, failureCode: null, revision: { increment: 1 }, sendKey, sendingByUserId: scope.userId,
    status: 'sending', subject: words.subject } })
  return { ...claimOf(row, sendKey, words, scope.userId, null), endpointId, recipients,
    followup: outboxReplyBinding(row) }
}

/** A scheduled item whose time has come, claimed only under the scheduling act its job carries. */
export const claimScheduledOutboxSend = async (
  tx: Tx, input: { itemId: string; scheduleId: string; now: Date },
): Promise<OutboxSendClaim | null> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM outbox_items WHERE id = ${input.itemId}::uuid FOR UPDATE`)
  const row = await tx.outboxItem.findUnique({ where: { id: input.itemId } })
  if (!row || row.status !== 'scheduled' || row.scheduleId !== input.scheduleId || !row.scheduledByUserId
    || !row.scheduledFor || row.scheduledFor.getTime() > input.now.getTime()) return null
  const sendKey = randomUUID()
  await tx.outboxItem.update({ where: { id: row.id }, data: { claimedAt: input.now, sendKey,
    ...(row.channel === 'apple_business' ? { appleReplyClaimKey: sendKey, deliveryReport: null } : {}),
    emailMediaClaimKey: row.channel === 'email' ? sendKey : undefined,
    emailAddressingClaimKey: row.channel === 'email' ? sendKey : undefined,
    sendingByUserId: row.scheduledByUserId, status: 'sending' } })
  return {
    ...claimOf(row, sendKey, { body: row.body, subject: row.subject }, row.scheduledByUserId, row.scheduledFor),
    followup: outboxReplyBinding(row),
    endpointId: row.emailSenderEndpointId ?? row.endpointId,
    recipients: row.channel === 'email' ? outboxEmailRecipients(row, row.recipientAddress) : undefined,
  }
}

export type OutboxSenders = {
  /** The sender's standing, asked again by the channel's sender under its own locks. */
  authorize: () => Promise<boolean>
  /** Null when this deployment cannot send email from a team mailbox. */
  email: ConnectedMailDeps | null
  /** Null when this deployment has no SMS provider. */
  sms: { runtime: CommsSmsRuntime; prepaid: () => Promise<SmsPrepaidAuthority | null> } | null
}

export type OutboxSendAnswer =
  | { kind: 'sent' }
  /** The number already has a conversation somebody else is handling. Nothing was sent. */
  | { kind: 'held' }
  /** The sender threw; its code. What it means is read from the message under the key. */
  | { kind: 'refused'; code: string; refusals?: EmailMediaRefusal[] }

const refusalCode = (error: unknown): string =>
  error instanceof AppleReplyError || error instanceof SmsDomainError
  || error instanceof CommsMailboxReplyError || error instanceof OutboxError ? error.code : 'SENDER_FAULT'

/** Serialize issuance with the team switch, so disabling also retires every earlier token. */
const issueOutboxPixel = async (prisma: PrismaClient, claim: OutboxSendClaim): Promise<string | undefined> => {
  const origin = outboxPixelOrigin()
  if (!origin) return undefined
  const token = await prisma.$transaction(async (tx) => {
    const enabled = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM teams
      WHERE id = ${claim.teamId}::uuid AND outbox_tracking_enabled FOR SHARE`)
    if (!enabled.length) return undefined
    const row = await tx.outboxItem.findFirst({ where: { id: claim.itemId, sendKey: claim.sendKey, status: 'sending',
      trackOpens: true, teamId: claim.teamId }, select: { pixelToken: true } })
    if (!row || row.pixelToken) return row?.pixelToken
    const token = randomUUID()
    const issued = await tx.outboxItem.updateMany({ where: { id: claim.itemId, sendKey: claim.sendKey,
      status: 'sending', pixelToken: null }, data: { pixelToken: token } })
    if (issued.count) return token
    return (await tx.outboxItem.findFirst({ where: { id: claim.itemId, sendKey: claim.sendKey },
      select: { pixelToken: true } }))?.pixelToken
  })
  return token ? new URL('/api/outbox/open/' + token, origin).href : undefined
}

export const sendOutboxClaim = async (
  prisma: PrismaClient, claim: OutboxSendClaim, senders: OutboxSenders,
): Promise<OutboxSendAnswer> => {
  const author = { kind: 'person' as const, userId: claim.byUserId }
  const binding = claim.followup
  const primary = claim.recipients?.to[0] ?? claim.to
  let claimRefusal: string | undefined
  const admitOutboxClaim = async (tx: Tx, channelClaimed: boolean) => {
    const active = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM outbox_items WHERE id = ${claim.itemId}::uuid
      AND send_key = ${claim.sendKey}::uuid AND status = 'sending' FOR UPDATE`
    if (!active.length) return false
    const recipients = claim.recipients ? [...claim.recipients.to, ...claim.recipients.cc] : [primary]
    try {
      if (!binding) {
        if (claim.channel !== 'email') return false
        await checkOutboxEmailRecipients(tx, claim.teamId, recipients)
        return true
      }
      await checkOutboxReply(tx, { binding, organizationId: claim.organizationId, teamId: claim.teamId,
        endpointId: claim.endpointId, userId: claim.byUserId, channel: claim.channel, primary,
        recipients, channelClaimed })
      return true
    } catch (error) {
      if (error instanceof OutboxError) {
        claimRefusal = error.code === 'OUTBOX_RECIPIENTS_INVALID' || error.details?.failure === 'address'
          ? 'ADDRESS_INVALID' : 'CONVERSATION_CHANGED'
        return false
      }
      throw error
    }
  }
  try {
    if ((binding || claim.channel === 'email') && !await prisma.commsMessage.count({ where: { clientRequestId: claim.sendKey } })
      && !await prisma.$transaction((tx) => admitOutboxClaim(tx, false))) {
      return { code: claimRefusal ?? 'CONVERSATION_CHANGED', kind: 'refused' }
    }
    if (claim.channel === 'apple_business') {
      if (!binding) return { code: 'REPLY_UNAVAILABLE', kind: 'refused' }
      await sendAppleBusinessReply(prisma, { ...binding, admitOutboxClaim, author, authorize: senders.authorize,
        organizationId: claim.organizationId, body: claim.body, idempotencyKey: claim.sendKey })
      return { kind: 'sent' }
    }
    if (claim.channel === 'sms') {
      if (!senders.sms) return { code: 'REPLY_UNAVAILABLE', kind: 'refused' }
      const prepaid = await senders.sms.prepaid()
      if (!prepaid) return { code: 'PREPAID_UNAVAILABLE', kind: 'refused' }
      const send = { author, authorize: senders.authorize, body: claim.body, idempotencyKey: claim.sendKey,
        organizationId: claim.organizationId, prepaid }
      if (binding) {
        await sendCommsSmsReply(prisma, { ...send, ...binding, admitOutboxClaim },
          smsReplyDependencies(senders.sms.runtime, send))
        return { kind: 'sent' }
      }
      const sent = await sendCommsFirstSms(prisma, { ...send, endpointId: claim.endpointId, to: claim.to },
        smsReplyDependencies(senders.sms.runtime, send))
      return sent.kind === 'held' ? { kind: 'held' } : { kind: 'sent' }
    }
    if (!senders.email) {
      await resolveEmailBodyMedia(prisma, { ...claim, authority: 'refuse' })
      return { code: 'REPLY_UNAVAILABLE', kind: 'refused' }
    }
    const openPixelUrl = await issueOutboxPixel(prisma, claim)
    if (binding) {
      await sendOutboxMailboxReply(prisma, { ...binding, admitOutboxClaim, author, authorize: senders.authorize,
        body: claim.body, openPixelUrl, idempotencyKey: claim.sendKey, organizationId: claim.organizationId,
        reviewedPrimary: primary, reviewedSubject: claim.subject ?? '', additionalTo: claim.recipients?.to.slice(1),
        cc: claim.recipients?.cc }, senders.email)
      return { kind: 'sent' }
    }
    await startCommsEmailConversation(prisma, { author, admitOutboxClaim, outboxItemId: claim.itemId,
      authorize: senders.authorize, body: claim.body, openPixelUrl,
      endpointId: claim.endpointId, idempotencyKey: claim.sendKey, organizationId: claim.organizationId,
      subject: claim.subject ?? '', teamId: claim.teamId, to: claim.recipients?.to[0] ?? claim.to,
      additionalTo: claim.recipients?.to.slice(1), cc: claim.recipients?.cc }, senders.email)
    return { kind: 'sent' }
  } catch (error) {
    if (error instanceof EmailMediaError) return { code: error.code, kind: 'refused', refusals: error.refusals }
    return { code: claimRefusal ?? refusalCode(error), kind: 'refused' }
  }
}

const FAILURES: Readonly<Record<string, OutboxFailure>> = {
  ADDRESS_INVALID: 'address',
  AUTHORITY_DENIED: 'authorization',
  BILLING_SMS_INSUFFICIENT_CREDITS: 'credits',
  FORBIDDEN: 'authorization',
  EMAIL_MEDIA_REFUSED: 'media',
  INTERRUPTED: 'interrupted',
  MESSAGE_TOO_LONG: 'rejected',
  NOT_FOUND: 'authorization',
  OUTBOX_SENDER_UNAVAILABLE: 'authorization',
  PREPAID_AUTHORIZATION_REQUIRED: 'authorization',
  PREPAID_SCOPE_CHANGED: 'authorization',
  PROVIDER_FAILED: 'rejected',
  PROVIDER_REJECTED: 'rejected',
}

/** Faults that pass by themselves: a scheduled send is tried again before it returns to review. */
const PASSING = new Set(['AUTHORITY_UNAVAILABLE', 'CONVERSATION_CHANGED', 'PREPAID_DISPATCH_UNAVAILABLE',
  'PREPAID_UNAVAILABLE', 'SENDER_FAULT'])

export const outboxFailureFor = (answer: OutboxSendAnswer): OutboxFailure =>
  answer.kind === 'held' ? 'held' : answer.kind === 'sent' ? 'interrupted' : FAILURES[answer.code] ?? 'sender'

export type OutboxSettlement =
  | { status: 'sent'; conversationId: string }
  | { status: 'to_review' | 'scheduled'; failure: OutboxFailure }
  /** Somebody else settled it first; nothing was written. */
  | { status: 'stale' }

/**
 * Settle from the message the key left: one that has not failed may have
 * left, so the item is sent; none, or a failed one, means nothing left, and
 * the item goes back with the reason — to the schedule when a passing fault
 * still has time to clear, else to To review.
 */
export const settleOutboxSend = async (
  prisma: PrismaClient | Tx, claim: OutboxSendClaim, answer: OutboxSendAnswer, now: Date = new Date(),
): Promise<OutboxSettlement> => {
  const message = await prisma.commsMessage.findUnique({ where: { clientRequestId: claim.sendKey },
    select: { conversationId: true, deliveryState: true, id: true, providerDeliveryStatus: true } })
  const guard = { id: claim.itemId, sendKey: claim.sendKey, status: 'sending' }
  // A channel claim may still be crossing its final dispatch fence. Recovery
  // resolves it under the stream lock before releasing the item's send key.
  if (message?.deliveryState === 'pending') return { status: 'stale' }
  if (message && message.deliveryState !== 'failed') {
    if (message.deliveryState === 'delivery_unknown'
      || (message.deliveryState === 'dispatching' && !message.providerDeliveryStatus)) await prisma.outboxItem.updateMany({
      where: { ...guard, deliveryReport: null }, data: { deliveryReport: 'delivery_unknown' },
    })
    const moved = await prisma.outboxItem.updateMany({ where: guard, data: { ...OUTBOX_UNSCHEDULED, claimedAt: null,
      conversationId: message.conversationId, failedAt: null, failureCode: null, messageId: message.id,
      revision: { increment: 1 }, sentAt: now, sentByUserId: claim.byUserId, status: 'sent' } })
    return moved.count === 1 ? { conversationId: message.conversationId, status: 'sent' } : { status: 'stale' }
  }
  const failure = outboxFailureFor(answer)
  const retry = claim.scheduledFor !== null && answer.kind === 'refused' && PASSING.has(answer.code)
    && !(claim.followup && answer.code === 'CONVERSATION_CHANGED')
    && now.getTime() - claim.scheduledFor.getTime() < OUTBOX_LIMITS.scheduleGiveUpMs
  const moved = await prisma.outboxItem.updateMany({ where: guard, data: {
    pixelToken: null, firstOpenedAt: null, claimedAt: null, failedAt: now, failureCode: failure,
    revision: { increment: 1 }, sendKey: null,
    sendingByUserId: null, ...(retry ? { status: 'scheduled' } : { ...OUTBOX_UNSCHEDULED, status: 'to_review' }),
  } })
  return moved.count === 1 ? { failure, status: retry ? 'scheduled' : 'to_review' } : { status: 'stale' }
}

/**
 * Claims a process left behind when it stopped between the claim and the
 * settlement: settled from the message the key left, exactly as the process
 * would have, with "interrupted" when nothing left.
 */
export const settleStaleOutboxClaims = async (prisma: PrismaClient, now: Date = new Date(),
  documentLinks?: Pick<EmailDocumentLinks, 'findActive'>): Promise<number> => {
  const stale = await prisma.outboxItem.findMany({
    where: { claimedAt: { lt: new Date(now.getTime() - OUTBOX_LIMITS.staleClaimMs) }, status: 'sending',
      sendKey: { not: null } },
    select: { body: true, channel: true, endpointId: true, id: true, organizationId: true,
      recipientAddress: true, sendKey: true, sendingByUserId: true, teamId: true },
    take: 50,
  })
  let settled = 0
  for (const row of stale) {
    if (!row.sendKey || !row.sendingByUserId) continue
    const claim = claimOf(row, row.sendKey, { body: '', subject: null }, row.sendingByUserId, null)
    let answer: OutboxSendAnswer = { code: 'INTERRUPTED', kind: 'refused' }
    const existing = claim.channel === 'email' && row.body && hasEmailBodyMedia(row.body)
      ? await prisma.commsMessage.findUnique({ where: { clientRequestId: claim.sendKey },
        select: { deliveryState: true } })
      : null
    if (claim.channel === 'email' && row.body && (!existing || existing.deliveryState === 'failed')) {
      try {
        await checkEmailBodyMediaAvailability(prisma, { ...claim, body: row.body, documentLinks })
      } catch (error) {
        if (!(error instanceof EmailMediaError)) throw error
        answer = { code: error.code, kind: 'refused', refusals: error.refusals }
      }
    }
    await recoverCommsReply(prisma, row.sendKey, now)
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM outbox_items WHERE id = ${row.id}::uuid FOR UPDATE`
      return settleOutboxSend(tx, claim, answer, now)
    })
    if (outcome.status !== 'stale') settled += 1
  }
  return settled
}
