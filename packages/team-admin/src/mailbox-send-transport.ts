import type { Prisma, PrismaClient } from '@prisma/client'
import {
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
import { markMailboxNeedsReauthorization } from './mailbox-connection-access.js'
import {
  MailboxCredentialMissingError,
  mailboxDialOptions,
  type MailboxConnectionRow,
} from './mailbox-connection-endpoints.js'
import { mailboxConnectionTestFailure } from './mailbox-connections.js'
import { nextMailboxFollowUp } from './mailbox-delivery.js'
import type { MailboxSendActionInput } from './mailbox-send-claim.js'
import { sealSentCopy } from './mailbox-send-follow-up.js'

/** The one SMTP boundary, shared by an immediate send and a held one. */

export type ClaimedMailboxSend = {
  action: { id: string; messageId: string }
  claimedAt: Date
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
  /** What a terminal outcome also erases; a held send drops its sealed message. */
  erase?: Prisma.MailboxSendActionUpdateManyMutationInput
}

/** A new attempt starts with nothing said about the last one. */
export const NO_FAILURE = { failureReason: null, failureDetail: null, failedAt: null } as const

/**
 * A 4yz or 5yz is the server saying no, also to a body it has read (RFC 5321
 * 4.2.1): nothing was delivered. Only silence after the body is unknown.
 */
const answeredNo = (error: SmtpError): boolean => error.code !== null && error.code >= 400 && error.code < 600

const neverLeft = (error: unknown): boolean => error instanceof MailDialError
  || (error instanceof SmtpError && (answeredNo(error) || !error.deliveryMayHaveStarted))

const isFinalRefusal = (error: unknown): boolean => error instanceof SmtpError && neverLeft(error)
  && (error.kind === 'recipient' || (error.code !== null && error.code >= 500))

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

/**
 * Send a `dispatching` action once and settle it. A failure that provably never
 * left returns it to `ready` with its reason; anything ambiguous is `delivery_unknown`.
 * What the server took is followed up: a copy for the Sent folder, and a watch for its return.
 */
export const transmitClaimedMailboxSend = async (
  prisma: PrismaClient,
  send: ClaimedMailboxSend,
  deps: Pick<ConnectedMailDeps, 'encryptionSecret' | 'sendMailbox' | 'authorizeDispatch'>,
): Promise<void> => {
  const { action, claimedAt, connection, mail } = send
  const dispatching = { id: action.id, state: 'dispatching' as const }
  const release = (failure?: unknown) => {
    const { reason, detail } = mailReasonFromSendFailure(failure)
    return prisma.mailboxSendAction.updateMany({
      where: dispatching, data: { state: 'ready', claimedAt: null,
        ...(failure === undefined ? {} : { failureReason: reason, failureDetail: detail, failedAt: new Date() }) },
    })
  }
  const unknown = () => prisma.mailboxSendAction.updateMany({
    where: dispatching, data: { state: 'delivery_unknown', claimedAt: null, ...send.erase },
  })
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
        ...(send.retainAcceptance ? {
          onAccepted: (reply, observedAt) => { acceptance = { reply, observedAt } },
        } : {}),
      })
    }
    if (deps.authorizeDispatch) await deps.authorizeDispatch(transmit)
    else await transmit()
  } catch (error) {
    if (!providerStarted) {
      await release()
      throw error
    }
    if (error instanceof MailboxCredentialMissingError || mailboxConnectionTestFailure(error) === 'credential_rejected') {
      await release(error)
      await markMailboxNeedsReauthorization(prisma, connection.id, connection)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    if (error instanceof SmtpError && error.kind === 'size') {
      await release(error)
      throw new ConnectedMailError('RESPONSE_TOO_LARGE', action.id)
    }
    if (isFinalRefusal(error)) {
      await release(error)
      throw new ConnectedMailError('DELIVERY_REJECTED', action.id)
    }
    if (neverLeft(error)) {
      await release(error)
      throw new ConnectedMailError('PROVIDER_FAILED', action.id)
    }
    const settled = await unknown()
    throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id, settled.count === 1)
  }
  const sentAt = acceptance?.observedAt ?? new Date()
  try {
    const markSent = async (db: Prisma.TransactionClient) => {
      // A stale sweep may have made an in-flight provider call terminally unknown.
      const settled = await db.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'dispatching', claimedAt },
        data: { state: 'sent', sentAt, claimedAt: null, ...send.erase,
          followUpAt: nextMailboxFollowUp(sentAt, sentAt), sentCopyCiphertext: copyForSentFolder(send, email, deps) },
      })
      if (settled.count !== 1) throw new Error('mailbox send claim was terminalized')
    }
    const retain = send.retainAcceptance
    if (retain) {
      const observation = acceptance
      if (!observation) throw new Error('mailbox acknowledgement could not be retained')
      await prisma.$transaction(async tx => {
        await markSent(tx)
        await retain(tx, { actionId: action.id, messageId: action.messageId, ...observation })
      })
    } else await markSent(prisma)
  } catch {
    const settled = await unknown()
    throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id, settled.count === 1)
  }
}
