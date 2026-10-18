import { Prisma, type PrismaClient } from '@prisma/client'
import { prepareSavedActorAuthority, type HumanAuthorityAdmission,
  type PreparedSavedActorAuthority } from '@nessie/runtime'
import { stampRecipient, type ClaimedRecipient } from './recipients.js'

export type NewsletterCampaignSource = { id: string; organizationId: string; teamId: string;
  sentByUserId: string | null; sendActorContext: unknown }

/** A later login never supplies the scheduler's or sender's original authority. */
export const prepareNewsletterCampaignAuthority = async (
  prisma: PrismaClient, source: NewsletterCampaignSource, admission?: HumanAuthorityAdmission,
): Promise<PreparedSavedActorAuthority | null> => source.sentByUserId ? prepareSavedActorAuthority(prisma, {
  organizationId: source.organizationId, teamId: source.teamId, userId: source.sentByUserId,
  origin: source.sendActorContext,
}, admission) : null

const consumeCampaignSource = async (
  tx: Prisma.TransactionClient, source: NewsletterCampaignSource, authority: PreparedSavedActorAuthority,
): Promise<boolean> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM newsletter_campaigns WHERE id = ${source.id}::uuid FOR SHARE`)
  const current = await tx.newsletterCampaign.findUnique({ where: { id: source.id },
    select: { organizationId: true, teamId: true, sentByUserId: true, sendActorContext: true, status: true } })
  return Boolean(current && current.status === 'sending' && current.organizationId === source.organizationId
    && current.teamId === source.teamId && current.sentByUserId === source.sentByUserId
    && (await authority.consume(tx, current.sendActorContext)).status === 'allowed')
}

/** Check before decrypting the selected mailbox or opening its SMTP session. */
export const canUseNewsletterCampaignSource = (
  prisma: PrismaClient, source: NewsletterCampaignSource, authority: PreparedSavedActorAuthority,
): Promise<boolean> => prisma.$transaction(tx => consumeCampaignSource(tx, source, authority))

/** Take the ordinary recipient claim and original source custody together before SMTP. */
export const stampAuthorizedNewsletterRecipient = async (
  prisma: PrismaClient, source: NewsletterCampaignSource, admission: HumanAuthorityAdmission | undefined,
  recipient: Pick<ClaimedRecipient, 'id' | 'claimedAt'>, messageId: string,
): Promise<boolean> => {
  const authority = await prepareNewsletterCampaignAuthority(prisma, source, admission)
  if (authority?.decision.status !== 'allowed') return false
  return prisma.$transaction(async tx => {
    // Retain the newsletter's recipient-before-campaign locking order.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM newsletter_recipients WHERE id = ${recipient.id}::uuid FOR UPDATE`)
    if (!await consumeCampaignSource(tx, source, authority)) return false
    return stampRecipient(tx, recipient, messageId)
  })
}
