import { Prisma, type PrismaClient } from '@prisma/client'
import { normalizeOutboundAddress } from '@nessie/agent-mail'
import { prepareSavedActorAuthority, type HumanAuthorityAdmission,
  type PreparedSavedActorAuthority } from '@nessie/runtime'
import { createLivePersonDisplayResolver, type LivePersonDisplayResolver } from '@nessie/team-admin'

export type SubscriberAlertSource = { id: string; organizationId: string; teamId: string; userId: string;
  actorContext: unknown; startedAt: Date }

export const prepareSubscriberAlertAuthority = (
  prisma: PrismaClient, source: SubscriberAlertSource, admission?: HumanAuthorityAdmission,
) => prepareSavedActorAuthority(prisma, { ...source, origin: source.actorContext }, admission)

/** Preference changes invalidate old work even if the person chooses the same settings again. */
export const consumeSubscriberAlertAuthority = async (
  tx: Prisma.TransactionClient, source: SubscriberAlertSource, prepared: PreparedSavedActorAuthority,
): Promise<boolean> => {
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM newsletter_subscriber_alert_preferences WHERE id = ${source.id}::uuid FOR SHARE
  `)
  const current = await tx.newsletterSubscriberAlertPreference.findUnique({ where: { id: source.id },
    select: { organizationId: true, teamId: true, userId: true, actorContext: true, startedAt: true } })
  return Boolean(current && current.organizationId === source.organizationId && current.teamId === source.teamId
    && current.userId === source.userId && current.startedAt.getTime() === source.startedAt.getTime()
    && (await prepared.consume(tx, current.actorContext)).status === 'allowed')
}

/** Contact data is read as the original opted-in person; no copied UOA profile is consulted. */
export const subscriberRecipientAddress = async (
  prisma: PrismaClient, source: SubscriberAlertSource, authority: PreparedSavedActorAuthority,
  people?: LivePersonDisplayResolver,
): Promise<string | null> => {
  if ((await authority.consume(prisma, source.actorContext)).status !== 'allowed') return null
  const [person] = await (people ?? createLivePersonDisplayResolver()).resolve(prisma, {
    organizationId: source.organizationId, teamId: source.teamId, userIds: [source.userId],
    identity: authority.actorContext?.actionContext.uoaIdentity,
  })
  return person?.email ? normalizeOutboundAddress(person.email) : null
}
