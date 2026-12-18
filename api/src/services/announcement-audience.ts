import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority, resolveLiveEntitlementDecision } from '@nessie/runtime'
import { channelInTeamWhere, channelRoomTeamId, resolveChannelOwningTeamId } from '@nessie/db'

import { prepareTeamMembershipSnapshot, consumeTeamMembershipSnapshot,
  type PreparedTeamMembershipSnapshot } from '@nessie/team-admin'

export type AnnouncementRecipient =
  | { recipientUoaSub: string; localUserId?: string; displayName?: string | null }
  | { recipientUserId: string; localUserId: string; displayName?: string | null }

export class AnnouncementAudienceIncompleteError extends Error {}
export class AnnouncementMembershipUnavailableError extends Error {}

type AudienceChannel = {
  organizationId: string
  teamId: string
  project: {
    teamId: string | null
    team: { externalTeamId: string | null; organizationWide?: boolean } | null
  } | null
  organization: { externalOrgId: string | null }
  team: { externalTeamId: string | null; organizationWide?: boolean }
}

/**
 * The team an announcement reaches: the channel's project's team. A shared
 * room is in its team's channel root, whose `Channel.teamId` is a hidden
 * system team, so the project — not the channel — names it.
 */
export const announcementAudienceTeam = (channel: Pick<AudienceChannel, 'project' | 'team' | 'teamId'>) => {
  if (!channel.project) throw new AnnouncementAudienceIncompleteError('Announcements require a project-backed channel')
  return channel.project.teamId
    ? {
        externalTeamId: channel.project.team?.externalTeamId ?? null,
        id: channel.project.teamId,
        organizationWide: channel.project.team?.organizationWide ?? false,
      }
    : {
        externalTeamId: channel.team.externalTeamId,
        id: channel.teamId,
        organizationWide: channel.team.organizationWide ?? false,
      }

}

/** The select every reader of `announcementAudienceTeam` needs on a channel's project. */
export const announcementAudienceProjectSelect = {
  select: { teamId: true, team: { select: { externalTeamId: true, organizationWide: true } } },
} as const

export type PreparedAnnouncementAudience = { recipients: AnnouncementRecipient[];
  snapshot?: PreparedTeamMembershipSnapshot; scope?: { organizationId: string; teamId: string } }

/** Freeze the exact active scope, with UOA subjects instead of mirrored people. */
export const prepareAnnouncementAudience = async (
  prisma: PrismaClient,
  channel: AudienceChannel,
  actorContext: AuthorizedActionContext,
  authorUserId: string,
): Promise<PreparedAnnouncementAudience> => {
  const externalOrgId = channel.organization.externalOrgId
  if (externalOrgId) {
    const scope = { organizationId: channel.organizationId, teamId: announcementAudienceTeam(channel).id }
    if (actorContext.actor.actorType !== 'user' || actorContext.actor.actorId !== authorUserId
      || actorContext.tenant.organizationId !== scope.organizationId
      || (actorContext.tenant.teamId ?? actorContext.actionContext.teamId) !== scope.teamId) {
      throw new AnnouncementAudienceIncompleteError('Announcement author scope has changed')
    }
    const snapshot = await prepareTeamMembershipSnapshot(prisma, actorContext)
    const members = await consumeTeamMembershipSnapshot(prisma, snapshot, scope)
    const users = await prisma.user.findMany({ where: { id: { in: members.map(member => member.userId) } },
      select: { id: true, uoaSub: true } })
    const subjectByUser = new Map(users.map(user => [user.id, user.uoaSub]))
    // An announcement is the whole team's, which a guest of it does not see.
    const recipients: AnnouncementRecipient[] = members.filter(member =>
      member.userId !== authorUserId && !member.guest).map(member => {
      const subject = subjectByUser.get(member.userId)
      if (!subject) throw new AnnouncementAudienceIncompleteError('Announcement recipient has no UOA reference')
      return { recipientUoaSub: subject, localUserId: member.userId, displayName: member.displayName }
    })
    for (const recipient of recipients) Object.freeze(recipient)
    Object.freeze(recipients)
    return { recipients, snapshot, scope }
  }

  const memberships = await prisma.teamMember.findMany({
    where: { teamId: announcementAudienceTeam(channel).id, userId: { not: authorUserId },
      user: { uoaSub: null, organizationMembers: { some: {
        organizationId: channel.organizationId, deactivatedAt: null,
      } } },
    },
    select: { userId: true, user: { select: { displayName: true } } },
  })
  return { recipients: [...new Map(memberships.map((member) => [member.userId, member])).values()].map((member) => ({
    recipientUserId: member.userId,
    displayName: member.user.displayName,
    localUserId: member.userId,
  })) }
}

/** Status reads reuse canonical audience preparation without creating an authorisation. */
export const listAnnouncementRecipients = async (
  ...args: Parameters<typeof prepareAnnouncementAudience>
): Promise<AnnouncementRecipient[]> => (await prepareAnnouncementAudience(...args)).recipients

/** Both receipt and bell alert commit with the message. */
export const persistAnnouncementAudience = async (
  tx: Prisma.TransactionClient,
  input: {
    messageId: string
    organizationId: string
    channelId: string
    threadId: string
    rootMessageId?: string
    authorUserId: string
    recipients: AnnouncementRecipient[]
    preparedAudience?: PreparedAnnouncementAudience
    mentionedUserIds: string[]
  },
): Promise<string[]> => {
  const organization = await tx.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (organization?.externalOrgId) {
    const prepared = input.preparedAudience
    if (!prepared?.snapshot || !prepared.scope || prepared.scope.organizationId !== input.organizationId
      || await resolveChannelOwningTeamId(tx, {
        channelId: input.channelId, organizationId: input.organizationId,
      }) !== prepared.scope.teamId) {
      throw new AnnouncementAudienceIncompleteError('Announcement audience requires its original author')
    }
    const members = await consumeTeamMembershipSnapshot(tx, prepared.snapshot, prepared.scope)
    const eligible = new Set(members.map(member => member.userId))
    if (input.recipients !== prepared.recipients || input.recipients.some(recipient =>
      !recipient.localUserId || !eligible.has(recipient.localUserId))) {
      throw new AnnouncementAudienceIncompleteError('Announcement audience has changed')
    }
  }
  await tx.announcementDelivery.createMany({
    data: input.recipients.map((recipient) => ({
      messageId: input.messageId,
      ...('recipientUoaSub' in recipient
        ? { recipientUoaSub: recipient.recipientUoaSub }
        : { recipientUserId: recipient.recipientUserId }),
    })),
    skipDuplicates: true,
  })
  const announcementUserIds = new Set(input.recipients.flatMap((recipient) =>
    recipient.localUserId ? [recipient.localUserId] : [],
  ))
  const allUserIds = [...new Set([...announcementUserIds, ...input.mentionedUserIds])]
    .filter((userId) => userId !== input.authorUserId)
  if (allUserIds.length > 0) {
    await tx.userAlert.createMany({
      data: allUserIds.map((userId) => ({
        organizationId: input.organizationId,
        userId,
        kind: 'mention' as const,
        isAnnouncement: announcementUserIds.has(userId),
        eventKey: `announcement:${input.messageId}`,
        messageId: input.messageId,
        channelId: input.channelId,
        threadId: input.threadId,
        ...(input.rootMessageId ? { rootMessageId: input.rootMessageId } : {}),
        actorUserId: input.authorUserId,
      })),
      skipDuplicates: true,
    })
  }
  return allUserIds
}

/**
 * A bell read turns a subject entitlement that has no bell row yet into the
 * normal row. Posting already writes the row for every recipient it can name,
 * so this only finds a delivery whose `(user, announcement:<message>)` row is
 * missing — in steady state it reads nothing and writes nothing. `uoaTeamIds`
 * is the reader's current UOA entitlement from the request's one admission;
 * a reader without one has nothing to backfill.
 */
export const materializeAnnouncementAlerts = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  uoaTeamIds: readonly string[] | undefined,
): Promise<void> => {
  const identity = actorContext.actionContext.uoaIdentity
  const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  if (!identity || !teamId || !uoaTeamIds || actorContext.actor.actorType !== 'user') return
  const userId = actorContext.actor.actorId
  const organizationId = actorContext.tenant.organizationId
  const deliveries = await prisma.announcementDelivery.findMany({
    where: { recipientUoaSub: identity.subject,
      message: { deletedAt: null, thread: { channel: { organizationId, ...channelInTeamWhere(teamId, userId) } },
        // Both writers key the row `announcement:<messageId>` on this message.
        userAlerts: { none: { userId, eventKey: { startsWith: 'announcement:' } } } },
    },
    include: { message: { select: {
      createdAt: true, userId: true, threadId: true, rootMessageId: true,
      thread: { select: { channel: { select: {
        id: true, teamId: true, project: { select: { teamId: true } },
      } } } },
    } } },
  })
  if (deliveries.length === 0) return
  const rows = deliveries.filter((delivery) => {
    const channel = delivery.message.thread.channel
    return uoaTeamIds.includes(channelRoomTeamId(channel))
  }).map((delivery) => ({
    organizationId,
    userId,
    kind: 'mention' as const,
    isAnnouncement: true,
    eventKey: `announcement:${delivery.messageId}`,
    messageId: delivery.messageId,
    threadId: delivery.message.threadId,
    rootMessageId: delivery.message.rootMessageId,
    channelId: delivery.message.thread.channel.id,
    actorUserId: delivery.message.userId,
    createdAt: delivery.message.createdAt,
  }))
  if (rows.length > 0) await prisma.userAlert.createMany({ data: rows, skipDuplicates: true })
}

/** The selected team's current admission, never a union of other teams' alerts. */
export const currentAnnouncementTeamIds = async (
  prisma: PrismaClient, actorContext: AuthorizedActionContext,
): Promise<string[]> => {
  const userId = actorContext.actor.actorId
  const organizationId = actorContext.tenant.organizationId
  const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
  if (!teamId || actorContext.actor.actorType !== 'user') return []
  const organization = await prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  if (organization?.externalOrgId) {
    const current = await consumeActorHumanAuthority(prisma, actorContext)
    if (current.status === 'unavailable') throw new AnnouncementMembershipUnavailableError()
    return current.status === 'allowed' && current.entitlements.kind === 'uoa'
      && current.entitlements.teamIds.includes(teamId) ? [teamId] : []
  }
  if (actorContext.actionContext.uoaIdentity) return []
  const decision = await resolveLiveEntitlementDecision(prisma, { organizationId, userId })
  if (decision.status === 'unavailable') throw new AnnouncementMembershipUnavailableError()
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'local') return []
  const teams = await prisma.teamMember.findMany({ where: { userId, teamId,
    team: { project: { organizationId } } }, select: { teamId: true } })
  return teams.map(team => team.teamId)
}
