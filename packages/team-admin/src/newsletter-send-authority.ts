import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { captureSavedActorAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext, NewsletterSendAuthorization } from '@nessie/schemas'
import type { NewsletterScope } from './newsletter-errors.js'
import { NewsletterError } from './newsletter-errors.js'
import { lockNewsletterSender } from './newsletter-senders.js'
import type { MailboxConnectionRow } from './mailbox-connection-endpoints.js'

type Db = PrismaClient | Prisma.TransactionClient

/** Product mailbox configuration only; never credentials or a copy of a human profile. */
export const newsletterSenderBinding = (sender: MailboxConnectionRow): string => createHash('sha256').update(JSON.stringify([
  sender.id, sender.organizationId, sender.teamId, sender.ownerUserId, sender.ownershipRevision, sender.address,
  sender.username, sender.smtpHost, sender.smtpPort, sender.smtpSecurity,
])).digest('hex')

/** A new epoch retains its original source forever; publication changes only the campaign pointer. */
export const createNewsletterSendAuthority = async (
  tx: Prisma.TransactionClient, scope: NewsletterScope,
  input: { campaignId: string; actor: AuthorizedActionContext; contentRevision: number;
    senderConnectionId: string | null; previousEpochId: string | null; kind: 'initial' | 'resume' },
) => {
  const sender = await lockNewsletterSender(tx, { ...scope, actorContext: input.actor }, input.senderConnectionId)
  const captured = await captureSavedActorAuthority(tx, scope, input.actor)
  if (captured.decision.status !== 'allowed' || !captured.origin) {
    throw new NewsletterError('NEWSLETTER_NOT_READY', 'Your current sign-in could not authorize this send')
  }
  return tx.newsletterSendAuthorityEpoch.create({ data: {
    campaignId: input.campaignId, organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId,
    actorContext: captured.origin, previousEpochId: input.previousEpochId, kind: input.kind,
    contentRevision: input.contentRevision, senderConnectionId: input.senderConnectionId,
    senderBinding: newsletterSenderBinding(sender),
  } })
}

export const readNewsletterSendAuthorization = async (
  db: Db, scope: NewsletterScope, campaignId: string,
): Promise<NewsletterSendAuthorization> => {
  const campaign = await db.newsletterCampaign.findFirst({ where: { id: campaignId,
    organizationId: scope.organizationId, teamId: scope.teamId }, select: {
    currentSendAuthorityId: true, authorizationPause: true, contentRevision: true, status: true,
  } })
  if (!campaign) throw new NewsletterError('NEWSLETTER_CAMPAIGN_NOT_FOUND', 'Campaign not found')
  const [pendingRecipients, inProgress] = await Promise.all([
    db.newsletterRecipient.count({ where: { campaignId, state: 'pending' } }),
    db.newsletterRecipient.count({ where: { campaignId, state: 'sending' } }),
  ])
  return { epochId: campaign.currentSendAuthorityId,
    status: campaign.authorizationPause === 'unavailable' ? 'unavailable'
      : campaign.authorizationPause === 'required' || campaign.status === 'sending' && !campaign.currentSendAuthorityId
        ? 'required' : 'active',
    contentRevision: campaign.contentRevision, pendingRecipients, deliveryInProgress: inProgress > 0 }
}

/** The fixed pending set, not a person's profile; checked again under publication locks. */
export const newsletterPendingSnapshot = async (db: Db, campaignId: string) => {
  const [row] = await db.$queryRaw<Array<{ count: number; digest: string }>>(Prisma.sql`
    SELECT count(*)::int AS count,
      encode(sha256(convert_to(COALESCE(string_agg(
        jsonb_build_array(id,authority_id,provider_record_id,email)::text, ',' ORDER BY id), ''), 'UTF8')), 'hex') AS digest
    FROM newsletter_recipients WHERE campaign_id=${campaignId}::uuid AND state='pending'
  `)
  if (!row) throw new Error('The pending audience could not be read')
  return row
}
