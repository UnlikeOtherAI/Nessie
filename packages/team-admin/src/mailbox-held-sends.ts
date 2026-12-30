import type { MailboxSendAction, PrismaClient } from '@prisma/client'
import type { OutboundAttachment, OutboundInlineImage } from '@nessie/agent-mail'
import { openSecret, sealSecret } from '@nessie/runtime'
import { MESSAGE_UPLOAD_MAX_BYTES } from '@nessie/schemas'

import { ConnectedMailError, mailboxForActor, type Actor, type ConnectedMailDeps } from './connected-mail-core.js'
import { markMailboxNeedsReauthorization } from './mailbox-connection-access.js'
import { MailboxCredentialMissingError, mailboxEndpointsFor } from './mailbox-connection-endpoints.js'
import { requireCommsDispatchClaim, type MailboxSendActionInput } from './mailbox-send-claim.js'
import {
  failureOnRow, NO_FAILURE, settleMailboxSend, type MailboxSendFailure, type SettleMailboxFailure,
} from './mailbox-send-settlement.js'
import { attemptMailboxSend, type ClaimedMailboxSend } from './mailbox-send-transport.js'

/**
 * Undo Send for SMTP. The message exists only here until it leaves, so it is
 * sealed to its own action row and erased by every terminal transition.
 */

export const MAILBOX_UNDO_MIN_MS = 5_000
export const MAILBOX_UNDO_MAX_MS = 30_000
/** A send the server could not be reached for is retried this long before it is given back. */
const RETRY_WINDOW_MS = 2 * 60 * 1000
const RETRY_DELAY_MS = 30_000
/** The upload cap for files, and room for the signature's own pictures. */
const HELD_BYTES_MAX = MESSAGE_UPLOAD_MAX_BYTES + 1024 * 1024

type StoredFile<T> = Omit<T, 'content'> & { content: string }

type HeldMailboxPayload = {
  actor: Actor
  connection: { ownershipRevision: number; ownerUserId: string | null; teamId: string | null }
  mail: ClaimedMailboxSend['mail']
  html?: string
  inlineImages: StoredFile<OutboundInlineImage>[]
  attachments: StoredFile<OutboundAttachment>[]
  listUnsubscribe?: { url: string }
  autoSubmitted: boolean
}

const purposeFor = (actionId: string): string => `mailbox.held-send.${actionId}`

const store = <T extends { content: Buffer }>(file: T): StoredFile<T> =>
  ({ ...file, content: file.content.toString('base64') })

const restore = <T extends { content: Buffer }>(file: StoredFile<T>): T =>
  ({ ...file, content: Buffer.from(file.content, 'base64') }) as unknown as T

export const holdMailboxSend = async (
  prisma: PrismaClient,
  input: Omit<MailboxSendActionInput, 'inlineImages' | 'holdMs'> & {
    actionId: string; holdMs: number; inlineImages: OutboundInlineImage[]
  },
  deps: Pick<ConnectedMailDeps, 'encryptionSecret'>,
): Promise<Date> => {
  const files = [...input.attachments ?? [], ...input.inlineImages]
  if (files.reduce((sum, file) => sum + file.content.length, 0) > HELD_BYTES_MAX) {
    throw new ConnectedMailError('DELIVERY_REJECTED', input.actionId)
  }
  const { to, cc, bcc, subject, body, inReplyTo, references } = input.mail
  const payload: HeldMailboxPayload = {
    actor: input.holdActor ?? {
      organizationId: input.organizationId, userId: input.ownerUserId, teamId: input.connection.teamId ?? '',
    },
    connection: {
      ownershipRevision: input.connection.ownershipRevision,
      ownerUserId: input.connection.ownerUserId,
      teamId: input.connection.teamId,
    },
    mail: { to, cc, bcc, subject, body, inReplyTo, references },
    html: input.html,
    inlineImages: input.inlineImages.map(store),
    attachments: (input.attachments ?? []).map(store),
    listUnsubscribe: input.listUnsubscribe,
    autoSubmitted: input.automaticReply === true,
  }
  const holdMs = Math.min(Math.max(input.holdMs, MAILBOX_UNDO_MIN_MS), MAILBOX_UNDO_MAX_MS)
  const sendAfter = new Date(Date.now() + holdMs)
  const held = await prisma.mailboxSendAction.updateMany({
    where: { id: input.actionId, state: 'ready' },
    data: {
      state: 'held',
      sendAfter,
      heldCiphertext: sealSecret(deps.encryptionSecret, JSON.stringify(payload), purposeFor(input.actionId)),
    },
  })
  if (held.count !== 1) throw new ConnectedMailError('DELIVERY_UNKNOWN', input.actionId)
  return sendAfter
}

/** Cancel a held send inside its window. Repeating an undo answers the same way. */
export const undoHeldMailboxSend = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; connectionId: string; actionId: string },
  deps: { now?: () => Date } = {},
): Promise<{ id: string; state: 'cancelled'; cancelledAt: Date | null; messageId: string }> => {
  const now = deps.now?.() ?? new Date()
  const owned = {
    id: input.actionId, connectionId: input.connectionId,
    organizationId: input.organizationId, ownerUserId: input.userId,
  }
  await prisma.mailboxSendAction.updateMany({
    where: { ...owned, state: 'held', sendAfter: { gt: now } },
    data: { state: 'cancelled', cancelledAt: now, sendAfter: null, heldCiphertext: null },
  })
  const row = await prisma.mailboxSendAction.findFirst({
    where: owned, select: { id: true, state: true, cancelledAt: true, messageId: true },
  })
  if (!row) throw new ConnectedMailError('NOT_FOUND')
  // Too late: it is leaving or has left, and the caller must refresh.
  if (row.state !== 'cancelled') throw new ConnectedMailError('STALE_CURSOR', row.id)
  return { ...row, state: 'cancelled' }
}

export type HeldMailboxSendOutcome = {
  id: string
  organizationId: string
  /** `held`: to be retried. `ready`: it never left and will not be retried. */
  status: 'sent' | 'delivery_unknown' | 'held' | 'ready'
}

/** Of several recipients the bell names none: a refusal of one would read as if it were about another. */
const onlyRecipient = (mail: HeldMailboxPayload['mail']): string | null => {
  const all = [...mail.to, ...(mail.cc ?? []), ...(mail.bcc ?? [])]
  return all.length === 1 ? all[0]! : null
}

/** Why a send stopped before its mail server was asked. A fault of our own is worth another try. */
const failureBeforeSending = (error: unknown): MailboxSendFailure => {
  const own = !(error instanceof ConnectedMailError) || error.code === 'PROVIDER_FAILED'
  return { left: 'no', retryable: own, detail: null, reason: own ? 'server_unreachable'
    : error.code === 'NEEDS_REAUTHORIZATION' ? 'sign_in' : 'access_ended' }
}

/** Its sender has long left the composer: the bell is where they learn of anything but a delivery. */
const settleForAbsentSender = (
  row: Pick<MailboxSendAction, 'createdAt'>, now: Date, recipient: () => string | null,
): SettleMailboxFailure => (failure) => {
  if (failure.left === 'unknown') {
    return { state: 'delivery_unknown', news: [{ outcome: 'unknown', recipient: recipient(), reason: null }] }
  }
  if (failure.retryable && now.getTime() - row.createdAt.getTime() < RETRY_WINDOW_MS) {
    return { state: 'held', data: { sendAfter: new Date(now.getTime() + RETRY_DELAY_MS) } }
  }
  return { state: 'ready', data: failureOnRow(failure, now),
    news: [{ outcome: 'not_sent', recipient: recipient(), reason: failure.reason }] }
}

export type HeldMailboxSendDeps = Pick<ConnectedMailDeps, 'encryptionSecret' | 'sendMailbox'> & {
  now?: () => Date
}

/** Everything that may still stop a held send, checked again now that it is due. */
const openHeldSend = async (
  prisma: PrismaClient, row: MailboxSendAction, payload: HeldMailboxPayload, claimedAt: Date, deps: HeldMailboxSendDeps,
): Promise<ClaimedMailboxSend> => {
  const connection = await mailboxForActor(prisma, payload.actor, row.connectionId)
  if (connection.ownershipRevision !== payload.connection.ownershipRevision
    || connection.ownerUserId !== payload.connection.ownerUserId
    || connection.teamId !== payload.connection.teamId) throw new ConnectedMailError('NOT_FOUND')
  // A mailbox enrolled in Clients during the window now sends only through Clients.
  await requireCommsDispatchClaim(prisma, {
    clientRequestId: row.clientRequestId, connection, organizationId: row.organizationId,
    ownerUserId: row.ownerUserId, mail: { ...payload.mail, idempotencyKey: row.clientRequestId },
  })
  const endpoints = await mailboxEndpointsFor(prisma, connection, deps.encryptionSecret).catch(async (error: unknown) => {
    if (!(error instanceof MailboxCredentialMissingError)) throw error
    await markMailboxNeedsReauthorization(prisma, connection.id, connection)
    throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
  })
  return {
    action: row, claimedAt, connection, endpoints, mail: payload.mail, html: payload.html,
    inlineImages: payload.inlineImages.map((file) => restore<OutboundInlineImage>(file)),
    attachments: payload.attachments.map((file) => restore<OutboundAttachment>(file)),
    listUnsubscribe: payload.listUnsubscribe, autoSubmitted: payload.autoSubmitted,
  }
}

/**
 * Claim one due send and deliver it; null when it is not this caller's to send,
 * or no longer was by the time it ended.
 */
export const dispatchHeldMailboxSend = async (
  prisma: PrismaClient,
  actionId: string,
  deps: HeldMailboxSendDeps,
): Promise<HeldMailboxSendOutcome | null> => {
  const now = deps.now?.() ?? new Date()
  const claimed = await prisma.mailboxSendAction.updateMany({
    where: { id: actionId, state: 'held', sendAfter: { lte: now } },
    data: { state: 'dispatching', claimedAt: now, ...NO_FAILURE },
  })
  if (claimed.count !== 1) return null
  const row = await prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: actionId } })
  const outcome = (status: HeldMailboxSendOutcome['status']): HeldMailboxSendOutcome =>
    ({ id: row.id, organizationId: row.organizationId, status })
  let recipient: string | null = null
  const settleFailure = settleForAbsentSender(row, now, () => recipient)
  let send: ClaimedMailboxSend
  try {
    if (!row.heldCiphertext) throw new ConnectedMailError('NOT_FOUND')
    const payload = JSON.parse(
      openSecret(deps.encryptionSecret, row.heldCiphertext, purposeFor(row.id)),
    ) as HeldMailboxPayload
    recipient = onlyRecipient(payload.mail)
    send = await openHeldSend(prisma, row, payload, now, deps)
  } catch (error) {
    const settlement = settleFailure(failureBeforeSending(error))
    return await settleMailboxSend(prisma, { action: row, claimedAt: now }, settlement) ? outcome(settlement.state) : null
  }
  const attempt = await attemptMailboxSend(prisma, send, deps, settleFailure)
  return attempt.state === 'sent' || attempt.settled ? outcome(attempt.state) : null
}

/** Deliver every send whose Undo window has elapsed; one failure never strands the rest. */
export const sweepDueMailboxSends = async (
  prisma: PrismaClient,
  deps: HeldMailboxSendDeps,
): Promise<HeldMailboxSendOutcome[]> => {
  const now = deps.now?.() ?? new Date()
  const due = await prisma.mailboxSendAction.findMany({
    where: { state: 'held', sendAfter: { lte: now } },
    orderBy: { sendAfter: 'asc' },
    select: { id: true },
    take: 50,
  })
  const outcomes: HeldMailboxSendOutcome[] = []
  for (const { id } of due) {
    try {
      const outcome = await dispatchHeldMailboxSend(prisma, id, deps)
      if (outcome) outcomes.push(outcome)
    } catch {
      // The claim is durable: the stale sweep settles whatever this left behind.
      console.error('[mailbox-held-sends] failed to settle a held send')
    }
  }
  return outcomes
}
