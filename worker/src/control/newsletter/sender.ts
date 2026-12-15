import type { PrismaClient } from '@prisma/client'
import { SmtpError, type MailboxEndpoints } from '@nessie/agent-mail'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  MailboxCredentialMissingError,
  isCredentialRejection,
  mailboxEndpointsFor,
  markMailboxNeedsReauthorization,
  type MailboxConnectionRow,
} from '@nessie/team-admin'

import type { CampaignPause } from './campaign.js'
import { NEWSLETTER_SENDER_RECHECK_MS } from './pacing.js'

/**
 * The mailbox a campaign goes out through, looked at afresh by every batch:
 * a mailbox removed, disconnected or moved to another team since the send was
 * admitted stops the campaign without failing anybody it has not reached
 * (docs/standards/newsletter.md → "Sending"). A signup form's confirmation
 * email is sent through its form's mailbox by the same reading.
 */

export type NewsletterSender = { connection: MailboxConnectionRow; endpoints: MailboxEndpoints }

/** A mailbox that needs a person: the row is read again later, and nothing is dialled until it is active. */
export const SENDER_NEEDS_A_PERSON: CampaignPause = {
  ms: NEWSLETTER_SENDER_RECHECK_MS, reason: 'senderUnavailable', wait: 'fixed',
}

/** The team's own active mailbox and its sign-in, or null when the campaign or form has none it can use. */
export const resolveNewsletterSender = async (
  prisma: PrismaClient,
  owner: { organizationId: string; senderConnectionId: string | null; teamId: string },
  encryptionSecret: EncryptionKeyRingInput,
): Promise<NewsletterSender | null> => {
  if (!owner.senderConnectionId) return null
  const connection = await prisma.mailboxConnection.findFirst({
    where: {
      id: owner.senderConnectionId,
      organizationId: owner.organizationId,
      clientsOnly: false,
      status: 'active',
      teamId: owner.teamId,
    },
  })
  if (!connection) return null
  try {
    return { connection, endpoints: await mailboxEndpointsFor(prisma, connection, encryptionSecret) }
  } catch (error) {
    if (!(error instanceof MailboxCredentialMissingError)) throw error
    await markMailboxNeedsReauthorization(prisma, connection.id, connection)
    return null
  }
}

/**
 * Why a session could not be opened, as the pause it calls for. A refused
 * password marks the mailbox for reconnecting, as every other mailbox path
 * does, and from then on nothing signs in with it. A server that answered
 * "not now" is the provider's limit. Anything else — no route, no certificate,
 * no answer — is a mailbox out of reach for a while.
 */
export const pauseForSessionFailure = async (
  prisma: PrismaClient,
  connection: MailboxConnectionRow,
  error: unknown,
): Promise<CampaignPause> => {
  if (isCredentialRejection(error)) {
    await markMailboxNeedsReauthorization(prisma, connection.id, connection)
    return SENDER_NEEDS_A_PERSON
  }
  if (error instanceof SmtpError && error.kind === 'transient') return { reason: 'providerLimit', wait: 'growing' }
  return { reason: 'senderUnavailable', wait: 'growing' }
}
