import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, TeamMemberRecord } from '@nessie/schemas'
import { resolveLiveEntitlementDecision, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import {
  channelRoomTeamId,
  enqueueQueueJob,
  listUserAlertTeamProductScopes,
  type UserAlertCurrentAuthority,
  type UserAlertTeamProductScope,
} from '@nessie/db'
import { resolveLocalUserIdsByUoaSub, resolveUoaSubByLocalUserId } from '@nessie/team-admin'

import {
  listTeamMembers,
  withUoaRosterSubjectAssertion,
  type UoaRosterListQuery,
  type UoaRosterTeam,
} from './uoa-org-roster.js'

export type AnnouncementRecipient =
  | { recipientUoaSub: string; localUserId?: string; displayName?: string }
  | { recipientUserId: string; localUserId: string; displayName?: string }

export class AnnouncementAudienceIncompleteError extends Error {}
export class AnnouncementMembershipUnavailableError extends Error {}
export class AnnouncementMembershipDeniedError extends Error {}

export type AnnouncementAudienceDeps = {
  resolveEntitlementDeps?: ResolveLiveEntitlementsDeps
  readTeamMembers?: (
    team: UoaRosterTeam,
    query: UoaRosterListQuery,
  ) => Promise<{ items: TeamMemberRecord[]; meta: { hasMore: boolean; nextCursor: string | null } }>
}

type AudienceChannel = {
  organizationId: string
  teamId: string
  project: {
    teamId: string | null
    team: { externalTeamId: string | null } | null
  } | null
  organization: { externalOrgId: string | null }
  team: { externalTeamId: string | null }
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
      }
    : {
        externalTeamId: channel.team.externalTeamId,
        id: channel.teamId,
      }

}

/** The select every reader of `announcementAudienceTeam` needs on a channel's project. */
export const announcementAudienceProjectSelect = {
  select: { teamId: true, team: { select: { externalTeamId: true } } },
} as const

const listAllPages = async (
  load: (cursor?: string) => Promise<{
    items: TeamMemberRecord[]
    meta: { hasMore: boolean; nextCursor: string | null }
  }>,
): Promise<TeamMemberRecord[]> => {
  const result: TeamMemberRecord[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageNumber = 0; pageNumber < 1_000; pageNumber += 1) {
    const page = await load(cursor)
    result.push(...page.items)
    if (!page.meta.hasMore) return result
    const nextCursor = page.meta.nextCursor
    if (!nextCursor || cursors.has(nextCursor)) {
      throw new AnnouncementAudienceIncompleteError('Incomplete UOA announcement roster')
    }
    cursors.add(nextCursor)
    cursor = nextCursor
  }
  throw new AnnouncementAudienceIncompleteError('UOA announcement roster exceeded page bound')
}

/** Freeze the exact active scope, with UOA subjects instead of mirrored people. */
export const listAnnouncementRecipients = async (
  prisma: PrismaClient,
  channel: AudienceChannel,
  actorContext: AuthorizedActionContext,
  authorUserId: string,
  deps: AnnouncementAudienceDeps = {},
): Promise<AnnouncementRecipient[]> => {
  const externalOrgId = channel.organization.externalOrgId
  if (externalOrgId) {
    const identity = actorContext.actionContext.uoaIdentity
    if (!identity) throw new Error('A UOA announcement requires a verified session')
    const audienceTeam = announcementAudienceTeam(channel)
    const authorSubject = await resolveUoaSubByLocalUserId(
      prisma, channel.organizationId, authorUserId,
    )
    if (!authorSubject) throw new Error('Announcement author has no UOA principal binding')
    if (!audienceTeam.externalTeamId) throw new Error('Announcement team has no UOA team binding')
    const team = { externalOrgId, externalTeamId: audienceTeam.externalTeamId }
    const roster = await listAllPages((cursor) => deps.readTeamMembers
      ? deps.readTeamMembers(team, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) })
      : listTeamMembers(
        team,
        { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) },
        withUoaRosterSubjectAssertion(team, identity),
      ))
    if (roster.some((member) => member.status !== 'ACTIVE')) {
      throw new AnnouncementAudienceIncompleteError('UOA returned an incomplete active announcement roster')
    }
    const subjects = [...new Set(roster.filter((member) =>
      member.uoaSub !== authorSubject,
    ).map((member) => member.uoaSub))]
    const userBySubject = await resolveLocalUserIdsByUoaSub(prisma, channel.organizationId, subjects)
    const nameBySubject = new Map(roster.flatMap((member) =>
      member.displayName ? [[member.uoaSub, member.displayName] as const] : [],
    ))
    return subjects.map((recipientUoaSub) => ({
      recipientUoaSub,
      ...(nameBySubject.has(recipientUoaSub)
        ? { displayName: nameBySubject.get(recipientUoaSub) }
        : {}),
      ...(userBySubject.has(recipientUoaSub)
        ? { localUserId: userBySubject.get(recipientUoaSub) }
        : {}),
    }))
  }

  const memberships = await prisma.teamMember.findMany({
    where: { teamId: announcementAudienceTeam(channel).id, userId: { not: authorUserId },
      user: { organizationMembers: { some: {
        organizationId: channel.organizationId, deactivatedAt: null,
      } } },
    },
    select: { userId: true, user: { select: { displayName: true } } },
  })
  return [...new Map(memberships.map((member) => [member.userId, member])).values()].map((member) => ({
    recipientUserId: member.userId,
    displayName: member.user.displayName,
    localUserId: member.userId,
  }))
}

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
    mentionedUserIds: string[]
  },
): Promise<string[]> => {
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

/** First product visit turns a subject entitlement into the normal bell row. */
export const materializeAnnouncementAlerts = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  deps: AnnouncementAudienceDeps = {},
): Promise<void> => {
  const identity = actorContext.actionContext.uoaIdentity
  if (!identity || actorContext.actor.actorType !== 'user') return
  const userId = actorContext.actor.actorId
  const organizationId = actorContext.tenant.organizationId
  const deliveries = await prisma.announcementDelivery.findMany({
    where: { recipientUoaSub: identity.subject,
      message: { deletedAt: null, thread: { channel: { organizationId } } },
    },
    include: { message: { select: {
      createdAt: true, userId: true, threadId: true, rootMessageId: true,
      thread: { select: { channel: { select: {
        id: true, teamId: true, project: { select: { teamId: true } },
      } } } },
    } } },
  })
  if (deliveries.length === 0) return
  // `teamIds` is the current, verified set of local team bindings. Comparing
  // UOA's external ids to ChannelRoom's local UUID silently rejected every
  // valid bound announcement when the identifiers differed.
  const audience = await currentAnnouncementAudience(prisma, actorContext, deps)
  const currentTeamIds = audience.teamIds
  const rows = deliveries.filter((delivery) => {
    const channel = delivery.message.thread.channel
    return currentTeamIds.includes(channelRoomTeamId(channel))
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
  for (const delivery of deliveries) {
    if (!delivery.reminderClaimedAt || delivery.reminderMessageId || delivery.acknowledgedAt
      || !delivery.message.userId) continue
    await enqueueQueueJob(prisma, {
      topic: 'announcement.remind',
      payload: { messageId: delivery.messageId, senderUserId: delivery.message.userId,
        organizationId },
      idempotencyKey: `announcement-remind:login:${delivery.messageId}:${userId}`,
      maxAttempts: 8,
    })
  }
}

/** A current request's team set, never a durable UOA membership projection. */
export const currentAnnouncementAudience = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  deps: AnnouncementAudienceDeps = {},
): Promise<{
  teamIds: string[]
  teamProductScopes: UserAlertTeamProductScope[]
  currentAuthority?: UserAlertCurrentAuthority
}> => {
  const userId = actorContext.actor.actorId
  const organizationId = actorContext.tenant.organizationId
  const decision = await resolveLiveEntitlementDecision(prisma, {
    organizationId, userId,
    ...(actorContext.actionContext.uoaIdentity
      ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
  }, deps.resolveEntitlementDeps)
  if (decision.status === 'unavailable') throw new AnnouncementMembershipUnavailableError()
  if (decision.status === 'denied') throw new AnnouncementMembershipDeniedError()
  if (decision.entitlements.kind === 'uoa') {
    const identity = actorContext.actionContext.uoaIdentity
    if (!identity) throw new AnnouncementMembershipDeniedError()
    const localTeamIds = [...decision.entitlements.teamIds]
    const linkedTeams = await prisma.team.findMany({
      where: {
        id: { in: localTeamIds },
        project: { organizationId },
      },
      select: { externalOrgId: true, externalTeamId: true, id: true },
    })
    const candidateTeams = linkedTeams.filter((team) =>
      team.externalOrgId === identity.organizationId && team.externalTeamId,
    )
    const externalTeamCounts = new Map<string, number>()
    for (const team of candidateTeams) {
      const externalTeamId = team.externalTeamId
      if (externalTeamId) {
        externalTeamCounts.set(externalTeamId, (externalTeamCounts.get(externalTeamId) ?? 0) + 1)
      }
    }
    const teams = candidateTeams.filter((team) =>
      team.externalTeamId && externalTeamCounts.get(team.externalTeamId) === 1,
    )
    const externalTeamIds = teams.flatMap(({ externalTeamId }) =>
      externalTeamId ? [externalTeamId] : [],
    )
    const selectedTeamId = actorContext.tenant.teamId ?? null
    const selected = selectedTeamId ? teams.find(({ id }) => id === selectedTeamId) : undefined
    if (selectedTeamId && !selected) throw new AnnouncementMembershipDeniedError()
    const teamProductScopes = await listUserAlertTeamProductScopes(
      prisma, organizationId, teams.map(({ id }) => id),
    )
    return {
      teamIds: teams.map(({ id }) => id),
      teamProductScopes,
      currentAuthority: {
        kind: 'uoa', organizationId, userId,
        selectedTeamId, selectedExternalTeamId: selected?.externalTeamId ?? null,
        externalTeamIds,
        localTeamIds: teams.map(({ id }) => id),
        teamProductScopes,
        organizationRole: decision.entitlements.organizationRole,
      },
    }
  }
  const teams = await prisma.teamMember.findMany({
    where: { userId, team: {
      externalOrgId: null,
      externalTeamId: null,
      project: { organizationId, organization: { externalOrgId: null } },
    },
      user: { organizationMembers: { some: { organizationId, deactivatedAt: null } } } },
    select: { teamId: true },
  })
  const teamProductScopes = await listUserAlertTeamProductScopes(
    prisma, organizationId, teams.map(({ teamId }) => teamId),
  )
  return { teamIds: teams.map((team) => team.teamId), teamProductScopes }
}

export const currentAnnouncementTeamIds = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<string[]> => (await currentAnnouncementAudience(prisma, actorContext)).teamIds
