import type { PrismaClient } from '@prisma/client'

import { startCommsMailboxConversation } from './comms-mailbox-start.js'
import { CommsMailboxReplyError } from './comms-mailbox-reply.js'
import type { CommsReplyClaimInput, CommsReplyFile } from './comms-reply-admission.js'
import type { ConnectedMailSendDeps } from './connected-mail.js'

export type CommsEmailStartInput = Pick<CommsReplyClaimInput, 'admitOutboxClaim'> & {
  organizationId: string
  /** The selected team: the channel must be one of its own. */
  teamId: string
  endpointId: string
  to: string
  additionalTo?: string[]
  cc?: string[]
  subject: string
  includeSignature?: boolean
  body: string
  idempotencyKey: string
  author: { kind: 'person'; userId: string }
  /** The caller's own standing on the channel, asked again under the send's locks. */
  authorize: () => Promise<boolean>
  files?: readonly CommsReplyFile[]
  outboxItemId?: string
  openPixelUrl?: string
  bodyMedia?: false
  /** A marketing email's one-click unsubscribe address; the body already carries its footer. */
  listUnsubscribe?: { url: string }
}

/**
 * A person writes to a customer first from the selected team's email channel:
 * the mailbox reply's own claim, SMTP admission and uncertain-delivery
 * recovery, opening a conversation held by that person. The Inbox, Outbox and
 * Outreach supply how the person's standing is checked. An interactive request
 * has a live session and a queued send has the person's captured authority
 * (docs/standards/outreach.md →
 * "Delivery").
 */
export const startCommsEmailConversation = async (
  prisma: PrismaClient, input: CommsEmailStartInput, deps: ConnectedMailSendDeps,
) => {
  const endpoint = await prisma.commsEndpoint.findFirst({ where: { id: input.endpointId,
    organizationId: input.organizationId, teamId: input.teamId, provider: 'email' }, select: { id: true } })
  if (!endpoint || !await input.authorize()) {
    throw new CommsMailboxReplyError(404, 'NOT_FOUND', 'Email account not found')
  }
  return startCommsMailboxConversation(prisma, input, deps)
}
