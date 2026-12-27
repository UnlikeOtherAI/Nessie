import type { Prisma, PrismaClient } from '@prisma/client'
import {
  sendFromMailbox,
  SmtpError,
  type MailboxEndpoints,
  type OutboundAttachment,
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
import type { MailboxSendActionInput } from './mailbox-send-claim.js'

/** The one SMTP boundary, shared by an immediate send and a held one. */

export type ClaimedMailboxSend = {
  action: { id: string; messageId: string }
  claimedAt: Date
  connection: MailboxConnectionRow
  endpoints: MailboxEndpoints
  mail: { to: string[]; cc?: string[]; bcc?: string[]; subject: string; body: string; inReplyTo?: string }
  html?: string
  inlineImages: OutboundInlineImage[]
  attachments?: readonly OutboundAttachment[]
  listUnsubscribe?: { url: string }
  autoSubmitted: boolean
  retainAcceptance?: MailboxSendActionInput['retainAcceptance']
  /** What a terminal outcome also erases; a held send drops its sealed message. */
  erase?: Prisma.MailboxSendActionUpdateManyMutationInput
}

const isDeterministicPreDataRejection = (error: unknown): boolean =>
  error instanceof SmtpError
  && !error.deliveryMayHaveStarted
  && (error.kind === 'recipient' || (error.code !== null && error.code >= 500))

/**
 * Send a `dispatching` action once and settle it. A failure that provably never
 * left returns it to `ready`; anything ambiguous is `delivery_unknown`.
 */
export const transmitClaimedMailboxSend = async (
  prisma: PrismaClient,
  send: ClaimedMailboxSend,
  deps: Pick<ConnectedMailDeps, 'sendMailbox' | 'authorizeDispatch'>,
): Promise<void> => {
  const { action, claimedAt, connection, mail } = send
  const dispatching = { id: action.id, state: 'dispatching' as const }
  const release = () => prisma.mailboxSendAction.updateMany({
    where: dispatching, data: { state: 'ready', claimedAt: null },
  })
  const unknown = () => prisma.mailboxSendAction.updateMany({
    where: dispatching, data: { state: 'delivery_unknown', claimedAt: null, ...send.erase },
  })
  let providerStarted = false
  let acceptance: { reply: Buffer; observedAt: Date } | undefined
  try {
    const transmit = async () => {
      providerStarted = true
      await (deps.sendMailbox ?? sendFromMailbox)(send.endpoints, {
        bcc: mail.bcc, cc: mail.cc, inReplyTo: mail.inReplyTo, messageId: action.messageId,
        references: mail.inReplyTo ? [mail.inReplyTo] : undefined,
        subject: mail.subject, text: mail.body, to: mail.to,
        ...(send.html !== undefined ? { html: send.html } : {}),
        ...(send.inlineImages.length ? { inlineImages: send.inlineImages } : {}),
        ...(send.autoSubmitted ? { autoSubmitted: 'auto-replied' as const } : {}),
        ...(send.attachments?.length ? { attachments: [...send.attachments] } : {}),
        ...(send.listUnsubscribe ? { listUnsubscribe: send.listUnsubscribe } : {}),
      }, { ...mailboxDialOptions(), ...(send.retainAcceptance ? {
        onAccepted: (reply, observedAt) => { acceptance = { reply, observedAt } },
      } : {}) })
    }
    if (deps.authorizeDispatch) await deps.authorizeDispatch(transmit)
    else await transmit()
  } catch (error) {
    if (!providerStarted) {
      await release()
      throw error
    }
    if (error instanceof MailboxCredentialMissingError || mailboxConnectionTestFailure(error) === 'credential_rejected') {
      await release()
      await markMailboxNeedsReauthorization(prisma, connection.id, connection)
      throw new ConnectedMailError('NEEDS_REAUTHORIZATION')
    }
    if (error instanceof SmtpError && error.kind === 'size') {
      await release()
      throw new ConnectedMailError('RESPONSE_TOO_LARGE', action.id)
    }
    if (isDeterministicPreDataRejection(error)) {
      await release()
      throw new ConnectedMailError('DELIVERY_REJECTED', action.id)
    }
    if (error instanceof SmtpError && !error.deliveryMayHaveStarted) {
      await release()
      throw new ConnectedMailError('PROVIDER_FAILED', action.id)
    }
    const settled = await unknown()
    throw new ConnectedMailError('DELIVERY_UNKNOWN', action.id, settled.count === 1)
  }
  try {
    const markSent = async (db: Prisma.TransactionClient) => {
      // A stale sweep may have made an in-flight provider call terminally unknown.
      const settled = await db.mailboxSendAction.updateMany({
        where: { id: action.id, state: 'dispatching', claimedAt },
        data: { state: 'sent', sentAt: acceptance?.observedAt ?? new Date(), claimedAt: null, ...send.erase },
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
