import type { Prisma, PrismaClient } from '@prisma/client'
import {
  answeredNo,
  buildOutboundMime,
  MailDialError,
  mailReasonFromSendFailure,
  sendFromMailbox,
  SmtpError,
  type MailboxEndpoints,
  type OutboundAttachment,
  type OutboundEmail,
  type OutboundInlineImage,
} from '@nessie/agent-mail'

import { ConnectedMailError, type ConnectedMailDeps } from './connected-mail-core.js'
import { withdrawUnknownDelivery } from './mail-delivery-alerts.js'
import { markMailboxNeedsReauthorization } from './mailbox-connection-access.js'
import { mailboxDialOptions, type MailboxConnectionRow } from './mailbox-connection-endpoints.js'
import { mailboxConnectionTestFailure } from './mailbox-connections.js'
import { nextMailboxFollowUp } from './mailbox-delivery.js'
import type { MailboxSendActionInput } from './mailbox-send-claim.js'
import { sealSentCopy } from './mailbox-send-follow-up.js'
import {
  ERASED_HELD_MESSAGE, settleForWaitingSender, settleMailboxSend,
  type MailboxSendClaim, type MailboxSendFailure, type MailboxSendSettlement, type SettleMailboxFailure,
} from './mailbox-send-settlement.js'

/** The one SMTP boundary, shared by an immediate send and a held one. */

export type ClaimedMailboxSend = MailboxSendClaim & {
  action: { messageId: string }
  connection: MailboxConnectionRow
  endpoints: MailboxEndpoints
  mail: { to: string[]; cc?: string[]; bcc?: string[]; subject: string; body: string;
    inReplyTo?: string; references?: string[] }
  html?: string
  inlineImages: OutboundInlineImage[]
  attachments?: readonly OutboundAttachment[]
  listUnsubscribe?: { url: string }
  autoSubmitted: boolean
  retainAcceptance?: MailboxSendActionInput['retainAcceptance']
}

/**
 * How long the server may take over a message it has been handed. Its silence
 * can never be made good, so it gets far longer than any other answer, and still
 * less than the claim's own two minutes (`MAILBOX_SEND_STALE_CLAIM_WINDOW_MS`).
 */
const BODY_ANSWER_TIMEOUT_MS = 75_000

/**
 * A 4yz or 5yz is the server saying no, also to a body it has read (RFC 5321
 * 4.2.1): nothing was delivered. Only silence after the body is unknown.
 */
const neverLeft = (error: unknown): boolean => error instanceof MailDialError
  || (error instanceof SmtpError && (answeredNo(error) || !error.deliveryMayHaveStarted))

/** Trying again would be answered the same. A 4yz asks for exactly that: another try. */
const isFinalRefusal = (error: unknown): boolean =>
  error instanceof SmtpError && (error.kind === 'size' || (error.code !== null && error.code >= 500))

/** The same bytes the recipients got, with the blind ones a sender's own copy shows. */
const copyForSentFolder = (
  send: ClaimedMailboxSend, email: Omit<OutboundEmail, 'fromAddress'>, deps: Pick<ConnectedMailDeps, 'encryptionSecret'>,
): string | null => {
  try {
    return sealSentCopy(deps.encryptionSecret, send.action.id,
      buildOutboundMime({ ...email, fromAddress: send.endpoints.address, showBcc: true }))
  } catch {
    // The email has left. Failing to keep a copy of it must not make that uncertain.
    console.error('[mailbox-send-transport] a Sent copy could not be kept')
    return null
  }
}

export type MailboxSendAttempt =
  | { state: 'sent' }
  /** `settled`: this attempt still held its claim, so the state is the one it wrote. */
  | { state: MailboxSendSettlement['state']; settled: boolean; error: unknown }

/**
 * Send a `dispatching` action once and settle it: what certainly did not leave
 * is told apart from what nobody can know, and `settleFailure` says what either
 * leaves behind. What the server took is followed up: a copy for the Sent
 * folder, and a watch for its return. The row is this function's alone to
 * settle once the server may have been asked; if even that fails, the claim
 * stays for the sweep that ends abandoned ones.
 */
export const attemptMailboxSend = async (
  prisma: PrismaClient,
  send: ClaimedMailboxSend,
  deps: Pick<ConnectedMailDeps, 'encryptionSecret' | 'sendMailbox' | 'authorizeDispatch'>,
  settleFailure: SettleMailboxFailure = settleForWaitingSender,
): Promise<MailboxSendAttempt> => {
  const { action, claimedAt, connection, mail } = send
  const fail = async (
    failure: MailboxSendFailure, error: (settled: boolean) => unknown,
  ): Promise<MailboxSendAttempt> => {
    const settlement = settleFailure(failure)
    const settled = await settleMailboxSend(prisma, send, settlement).catch(() => {
      console.error('[mailbox-send-transport] an attempt could not be settled')
      return false
    })
    return { state: settlement.state, settled, error: error(settled) }
  }
  const unknown = () => fail({ left: 'unknown' }, (settled) => new ConnectedMailError('DELIVERY_UNKNOWN', action.id, settled))
  let providerStarted = false
  let acceptance: { reply: Buffer; observedAt: Date } | undefined
  const email: Omit<OutboundEmail, 'fromAddress'> = {
    bcc: mail.bcc, cc: mail.cc, date: claimedAt, inReplyTo: mail.inReplyTo, messageId: action.messageId,
    references: mail.references, subject: mail.subject, text: mail.body, to: mail.to,
    ...(send.html !== undefined ? { html: send.html } : {}),
    ...(send.inlineImages.length ? { inlineImages: send.inlineImages } : {}),
    ...(send.autoSubmitted ? { autoSubmitted: 'auto-replied' as const } : {}),
    ...(send.attachments?.length ? { attachments: [...send.attachments] } : {}),
    ...(send.listUnsubscribe ? { listUnsubscribe: send.listUnsubscribe } : {}),
  }
  try {
    const transmit = async () => {
      providerStarted = true
      await (deps.sendMailbox ?? sendFromMailbox)(send.endpoints, email, {
        ...mailboxDialOptions(),
        bodyAnswerTimeoutMs: BODY_ANSWER_TIMEOUT_MS,
        ...(send.retainAcceptance ? {
          onAccepted: (reply, observedAt) => { acceptance = { reply, observedAt } },
        } : {}),
      })
    }
    if (deps.authorizeDispatch) await deps.authorizeDispatch(transmit)
    else await transmit()
  } catch (error) {
    // Whoever refused the dispatch says why; the mail server was not asked.
    if (!providerStarted) return fail({ left: 'no', retryable: false, reason: null, detail: null }, () => error)
    if (!neverLeft(error)) return unknown()
    const { reason, detail } = mailReasonFromSendFailure(error)
    if (mailboxConnectionTestFailure(error) === 'credential_rejected') {
      const attempt = await fail({ left: 'no', retryable: false, reason, detail },
        () => new ConnectedMailError('NEEDS_REAUTHORIZATION'))
      await markMailboxNeedsReauthorization(prisma, connection.id, connection)
      return attempt
    }
    const final = isFinalRefusal(error)
    const code = !final ? 'PROVIDER_FAILED'
      : (error as SmtpError).kind === 'size' ? 'RESPONSE_TOO_LARGE' : 'DELIVERY_REJECTED'
    return fail({ left: 'no', retryable: !final, reason, detail }, () => new ConnectedMailError(code, action.id))
  }
  const sentAt = acceptance?.observedAt ?? new Date()
  try {
    const markSent = async (db: Prisma.TransactionClient) => {
      const data = { state: 'sent', sentAt, claimedAt: null, ...ERASED_HELD_MESSAGE,
        followUpAt: nextMailboxFollowUp(sentAt, sentAt), sentCopyCiphertext: copyForSentFolder(send, email, deps),
      } as const
      const own = await db.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'dispatching', claimedAt }, data,
      })
      if (own.count === 1) return
      // A slow server may say yes after the sweep has called this attempt unknown. Nothing is sent again after
      // that, so the unknown is this attempt's own, and the answer replaces it.
      const late = await db.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'delivery_unknown' }, data,
      })
      if (late.count !== 1) throw new Error('mailbox send claim was terminalized')
      await withdrawUnknownDelivery(db, action, claimedAt)
    }
    const retain = send.retainAcceptance
    if (retain) {
      const observation = acceptance
      if (!observation) throw new Error('mailbox acknowledgement could not be retained')
      await prisma.$transaction(async tx => {
        await markSent(tx)
        await retain(tx, { actionId: action.id, messageId: action.messageId, ...observation })
      })
    } else await prisma.$transaction(markSent)
  } catch {
    return unknown()
  }
  return { state: 'sent' }
}
