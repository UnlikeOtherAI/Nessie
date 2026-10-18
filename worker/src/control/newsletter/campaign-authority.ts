import { Prisma, type PrismaClient } from '@prisma/client'
import { prepareSavedActorAuthority, type HumanAuthorityAdmission,
  type PreparedSavedActorAuthority } from '@nessie/runtime'
import { lockNewsletterSender, newsletterSenderBinding, enqueueNewsletterSend, NewsletterError } from '@nessie/team-admin'
import { stampRecipient, type ClaimedRecipient } from './recipients.js'
import { NEWSLETTER_SENDER_RECHECK_MS } from './pacing.js'

export type NewsletterCampaignSource = { id: string; organizationId: string; teamId: string;
  sentByUserId: string | null; sendActorContext: unknown; authorityEpochId: string;
  senderConnectionId: string | null; contentRevision: number; senderBinding: string | null;
  allowLegacySenderBinding: boolean }

/** Only migration-created historical epochs may be used by a pre-upgrade unpinned job. */
export const loadNewsletterCampaignSource = async (
  prisma: PrismaClient, campaignId: string, expectedEpochId?: string,
): Promise<NewsletterCampaignSource | null> => {
  const campaign = await prisma.newsletterCampaign.findUnique({ where: { id: campaignId },
    include: { currentSendAuthority: true, organization: { select: { externalOrgId: true } } } })
  const epoch = campaign?.currentSendAuthority
  if (!campaign || !epoch || epoch.campaignId !== campaign.id || epoch.organizationId !== campaign.organizationId
    || epoch.teamId !== campaign.teamId || epoch.contentRevision !== campaign.contentRevision
    || epoch.senderConnectionId !== campaign.senderConnectionId
    || (expectedEpochId ? epoch.id !== expectedEpochId : epoch.kind !== 'historical')) return null
  return { id: campaign.id, organizationId: campaign.organizationId, teamId: campaign.teamId,
    sentByUserId: epoch.userId, sendActorContext: epoch.actorContext, authorityEpochId: epoch.id,
    contentRevision: epoch.contentRevision, senderConnectionId: epoch.senderConnectionId,
    senderBinding: epoch.senderBinding,
    allowLegacySenderBinding: campaign.organization.externalOrgId === null && epoch.kind === 'historical' }
}

export const prepareNewsletterCampaignAuthority = async (
  prisma: PrismaClient, source: NewsletterCampaignSource, admission?: HumanAuthorityAdmission,
): Promise<PreparedSavedActorAuthority | null> => source.sentByUserId ? prepareSavedActorAuthority(prisma, {
  organizationId: source.organizationId, teamId: source.teamId, userId: source.sentByUserId,
  origin: source.sendActorContext,
}, admission) : null

const consumeCampaignSource = async (
  tx: Prisma.TransactionClient, source: NewsletterCampaignSource, authority: PreparedSavedActorAuthority,
): Promise<'allowed' | 'required' | 'unavailable'> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM newsletter_campaigns WHERE id=${source.id}::uuid FOR SHARE`)
  const current = await tx.newsletterCampaign.findUnique({ where: { id: source.id },
    include: { currentSendAuthority: true, organization: { select: { externalOrgId: true } } } })
  const epoch = current?.currentSendAuthority
  if (!current || !epoch || current.status !== 'sending' || current.authorizationPause === 'required'
    || current.organizationId !== source.organizationId || current.teamId !== source.teamId
    || epoch.id !== source.authorityEpochId || epoch.campaignId !== source.id || epoch.userId !== source.sentByUserId
    || epoch.organizationId !== source.organizationId || epoch.teamId !== source.teamId
    || epoch.contentRevision !== source.contentRevision || epoch.senderConnectionId !== source.senderConnectionId
    || epoch.senderBinding !== source.senderBinding
    || current.contentRevision !== source.contentRevision || current.senderConnectionId !== source.senderConnectionId
  ) return 'required'
  const decision = await authority.consume(tx, epoch.actorContext)
  if (decision.status !== 'allowed') return decision.status === 'unavailable' || decision.status === 'expired'
    ? 'unavailable' : 'required'
  try {
    const sender = await lockNewsletterSender(tx, { organizationId: source.organizationId, teamId: source.teamId,
      userId: epoch.userId, actorContext: authority.actorContext }, current.senderConnectionId ?? '')
    if ((await authority.consume(tx, epoch.actorContext)).status !== 'allowed') return 'required'
    return source.senderBinding ? newsletterSenderBinding(sender) === source.senderBinding ? 'allowed' : 'required'
      : current.organization.externalOrgId === null && epoch.kind === 'historical' ? 'allowed' : 'required'
  } catch (error) {
    if (error instanceof NewsletterError) return 'required'
    throw error
  }
}

export const canUseNewsletterCampaignSource = (
  prisma: PrismaClient, source: NewsletterCampaignSource, authority: PreparedSavedActorAuthority,
): Promise<boolean> => prisma.$transaction(async tx => await consumeCampaignSource(tx, source, authority) === 'allowed')

/** A stale worker may never pause a successor epoch. Required pauses have no automatic adoption path. */
export const pauseNewsletterAuthorization = async (
  prisma: PrismaClient, source: NewsletterCampaignSource, status: 'required' | 'unavailable',
): Promise<void> => prisma.$transaction(async tx => {
  const changed = await tx.newsletterCampaign.updateMany({ where: { id: source.id, status: 'sending',
    currentSendAuthorityId: source.authorityEpochId,
    ...(status === 'unavailable' ? { OR: [{ authorizationPause: null },
      { authorizationPause: { not: 'required' } }] } : {}) }, data: { authorizationPause: status,
    ...(status === 'unavailable' ? { pausedUntil: new Date(Date.now() + NEWSLETTER_SENDER_RECHECK_MS),
      pauseReason: 'senderUnavailable' } : {}) } })
  if (changed.count && status === 'unavailable') await enqueueNewsletterSend(tx, { campaignId: source.id,
    authorityEpochId: source.authorityEpochId, delayMs: NEWSLETTER_SENDER_RECHECK_MS + 1_000 })
})

export const stampAuthorizedNewsletterRecipient = async (
  prisma: PrismaClient, source: NewsletterCampaignSource, admission: HumanAuthorityAdmission | undefined,
  recipient: Pick<ClaimedRecipient, 'id' | 'claimedAt' | 'attemptId' | 'authorityEpochId'>, messageId: string,
): Promise<'allowed' | 'required' | 'unavailable' | 'stale'> => {
  const authority = await prepareNewsletterCampaignAuthority(prisma, source, admission)
  if (authority?.decision.status !== 'allowed') return authority?.decision.status === 'unavailable'
    || authority?.decision.status === 'expired'
    ? 'unavailable' : 'required'
  return prisma.$transaction(async tx => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM newsletter_recipients WHERE id=${recipient.id}::uuid FOR UPDATE`)
    const standing = await consumeCampaignSource(tx, source, authority)
    if (standing !== 'allowed') return standing
    return await stampRecipient(tx, recipient, messageId) ? 'allowed' : 'stale'
  })
}
