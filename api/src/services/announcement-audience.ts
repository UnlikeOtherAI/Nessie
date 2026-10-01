import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { freshTeamAuthority, prepareOriginalNotificationIntents, readCurrentTeamDirectory } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'

export type AnnouncementRecipient =
  | { recipientUoaSub: string; localUserId: string; displayName: string }
  | { recipientUserId: string; localUserId: string; displayName: string }

export class AnnouncementAudienceIncompleteError extends Error {}
export class AnnouncementMembershipUnavailableError extends Error {}

type AudienceChannel = { organizationId: string; teamId: string }

const ownAnnouncementSource = async (actorContext: AuthorizedActionContext) => {
  const original = await freshTeamAuthority()
  if (original.scope.principalKind !== 'user' || original.scope.principalId !== actorContext.actor.actorId
    || original.scope.organizationId !== actorContext.tenant.organizationId) {
    throw new TeamScopeError('The original announcement reader is required.')
  }
  return original
}

/** Shared-channel roots have the same real-Team audience as every other room. */
export const listAnnouncementRecipients = async (
  _prisma: PrismaClient,
  channel: AudienceChannel,
  actorContext: AuthorizedActionContext,
  authorUserId: string,
): Promise<AnnouncementRecipient[]> => {
  const original = await ownAnnouncementSource(actorContext)
  if (channel.organizationId !== original.scope.organizationId || channel.teamId !== original.scope.teamId) {
    throw new TeamScopeError('The original announcement Team is required.')
  }
  const members = await readCurrentTeamDirectory()
  await freshTeamAuthority()
  return members.filter((member) => member.userId !== authorUserId).map((member) => ({
    ...(member.uoaSubject ? { recipientUoaSub: member.uoaSubject } : { recipientUserId: member.userId }),
    localUserId: member.userId,
    displayName: member.displayName,
  }))
}

/** Audience receipts and metadata-only recipient intents commit with the actual message. */
export const persistAnnouncementAudience = async (
  tx: Prisma.TransactionClient,
  input: {
    messageId: string
    authorUserId: string
    recipients: AnnouncementRecipient[]
    mentionedUserIds: string[]
  },
): Promise<Awaited<ReturnType<typeof prepareOriginalNotificationIntents>>> => {
  await tx.announcementDelivery.createMany({
    data: input.recipients.map((recipient) => ({
      messageId: input.messageId,
      ...('recipientUoaSub' in recipient
        ? { recipientUoaSub: recipient.recipientUoaSub }
        : { recipientUserId: recipient.recipientUserId }),
    })),
    skipDuplicates: true,
  })
  const recipientUserIds = [...new Set([
    ...input.recipients.map((recipient) => recipient.localUserId), ...input.mentionedUserIds,
  ])].filter((userId) => userId !== input.authorUserId)
  return prepareOriginalNotificationIntents(tx, { kind: 'announcement', messageId: input.messageId,
    recipientUserIds })
}

/** An entitled person's own first visit may materialize their subject receipt. */
export const materializeAnnouncementAlerts = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<void> => {
  const original = await ownAnnouncementSource(actorContext)
  const scope = original.scope
  const recipient = original.uoaIdentity
    ? { recipientUoaSub: original.uoaIdentity.subject } : { recipientUserId: scope.principalId }
  await prisma.$transaction(async (tx) => {
    const deliveries = await tx.announcementDelivery.findMany({
      where: { ...recipient, message: { deletedAt: null,
        thread: { channel: { organizationId: scope.organizationId, teamId: scope.teamId } } } },
      include: { message: { select: {
        createdAt: true, userId: true, threadId: true, rootMessageId: true,
        thread: { select: { channelId: true } },
      } } },
    })
    await freshTeamAuthority()
    const rows = deliveries.map((delivery) => ({
      organizationId: scope.organizationId,
      teamId: scope.teamId,
      userId: scope.principalId,
      kind: 'mention' as const,
      isAnnouncement: true,
      eventKey: `announcement:${delivery.messageId}`,
      messageId: delivery.messageId,
      threadId: delivery.message.threadId,
      rootMessageId: delivery.message.rootMessageId,
      channelId: delivery.message.thread.channelId,
      actorUserId: delivery.message.userId,
      createdAt: delivery.message.createdAt,
    }))
    if (rows.length) await tx.userAlert.createMany({ data: rows, skipDuplicates: true })
    await freshTeamAuthority()
  })
}

/** Alert contents are confined to the original admitted Team, including roots. */
export const currentAnnouncementTeamIds = async (
  _prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<string[]> => [(await ownAnnouncementSource(actorContext)).scope.teamId]
