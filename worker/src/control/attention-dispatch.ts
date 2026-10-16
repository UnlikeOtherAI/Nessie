import type { PrismaClient } from '@prisma/client'
import { resolveKnowledgeSpaceTeamId } from '@nessie/db'
import { canReadKnowledgePageVersion, canReadSpace, loadSpaceViewer } from '@nessie/knowledge'
import { type AttentionDispatchJobPayload } from '@nessie/schemas'
import {
  hasLiveTeamEntitlement,
  resolveDisclosureViewer,
  resolveLiveEntitlementDecision,
  resolveLiveEntitlements,
  UoaEntitlementAuthorizationError,
} from '@nessie/runtime'
import { listLiveTeamPeopleWithNames } from '@nessie/team-admin'
import type { PushPayload, WebPushCredentials } from '@nessie/push'

import { shouldSuppressPushForPreferences } from './push-preferences.js'
import { loadPushBadgeCount, type PushBadgePrisma } from './push-badge.js'
import { defaultPushRetryDelayMs } from './push-retry.js'
import { formatPushCopy, type PushCopyKey } from './push-notification-copy.js'
import {
  deliverToRecipients,
  loadPushCredentials,
  type PushDeliveryPrisma,
  type PushDispatchSummary,
  type PushSenders,
} from './push-delivery-core.js'

export type AttentionDispatchPrisma = PushDeliveryPrisma & PushBadgePrisma & Pick<
  PrismaClient,
  | 'agent' | 'knowledgePageVersion' | 'organization' | 'organizationMember'
  | 'organizationPrincipal'
  | 'productAccountLink' | 'projectMember' | 'team' | 'teamMember' | 'userAlert'
>

export type AttentionDispatchDeps = {
  encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput
  now?: () => Date
  prisma: AttentionDispatchPrisma
  retryDelayMs?: (completedAttempt: number) => number
  senders?: PushSenders
  webPush?: WebPushCredentials
}

const TERMINAL_TASK_STATUSES = new Set(['done', 'cancelled'])

type AttentionAlert = NonNullable<Awaited<ReturnType<AttentionDispatchPrisma['userAlert']['findFirst']>>>

const hasCurrentOrganizationEntitlement = async (
  prisma: AttentionDispatchPrisma,
  organizationId: string,
  userId: string,
): Promise<boolean> => {
  const decision = await resolveLiveEntitlementDecision(prisma, {
    allowStoredIdentity: true, organizationId, userId,
  })
  if (decision.status === 'unavailable') throw new UoaEntitlementAuthorizationError('unavailable')
  return decision.status === 'allowed'
}

const hasCurrentTeamEntitlement = async (
  prisma: AttentionDispatchPrisma,
  organizationId: string,
  teamId: string | null,
  userId: string,
): Promise<boolean> => {
  if (!teamId) return false
  return hasLiveTeamEntitlement(prisma, { organizationId, teamId, userId })
}

const currentTeamPersonNames = async (
  prisma: AttentionDispatchPrisma,
  input: { organizationId: string; teamId: string; readerUserId: string; personUserIds: Array<string | null> },
): Promise<Map<string, string | null>> => {
  const people = await listLiveTeamPeopleWithNames(prisma, {
    allowStoredIdentity: true,
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.readerUserId,
  })
  const requestedIds = new Set(input.personUserIds.filter((id): id is string => Boolean(id)))
  return new Map(people
    .filter((person) => requestedIds.has(person.userId))
    .map((person) => [person.userId, person.displayName]))
}

const resolveAttention = async (
  prisma: AttentionDispatchPrisma,
  payload: AttentionDispatchJobPayload,
): Promise<{
  alert: AttentionAlert
  body: string
  bodyCopyKey: PushCopyKey
  copyValues: Record<string, string | number>
  collapseId: string
  preferences: unknown
  preferenceKind: 'assignedWork' | 'incomingCalls' | 'publishedKnowledge'
  surface:
    | { kind: 'channel'; channelId: string; rootMessageId: null; threadId: string }
    | { kind: 'project_board'; projectId: string }
    | { kind: 'knowledge_space'; spaceId: string }
  title: string
  titleCopyKey: PushCopyKey
  url: string
} | null> => {
  const alert = await prisma.userAlert.findFirst({
    where: { id: payload.alertId, readAt: null },
    include: {
      actorUser: { select: { id: true } },
      call: {
        select: {
          channel: { select: { id: true, label: true, teamId: true,
            project: { select: { teamId: true } } } },
          id: true,
          startedBy: { select: { id: true } },
        },
      },
      knowledgePage: {
        include: {
          space: {
            include: { members: { where: { userId: { not: null } }, select: { userId: true } } },
          },
        },
      },
      task: {
        select: { archivedAt: true, assigneeUserId: true, id: true, projectId: true,
          project: { select: { teamId: true } }, status: true, title: true },
      },
      user: { select: { preferences: true } },
    },
  })
  if (!alert || !await hasCurrentOrganizationEntitlement(prisma, alert.organizationId, alert.userId)) return null

  if (alert.kind === 'task_assigned') {
    if (!alert.task || !alert.task.projectId || alert.task.assigneeUserId !== alert.userId
      || !alert.task.project || alert.task.archivedAt
      || TERMINAL_TASK_STATUSES.has(alert.task.status)) return null
    const teamId = alert.task.project.teamId
    if (!teamId || !await hasCurrentTeamEntitlement(prisma, alert.organizationId, teamId, alert.userId)) return null
    const projectMembership = await prisma.projectMember.findFirst({
      where: { projectId: alert.task.projectId, userId: alert.userId },
      select: { id: true },
    })
    if (!projectMembership) return null
    const names = teamId ? await currentTeamPersonNames(prisma, {
      organizationId: alert.organizationId,
      teamId,
      readerUserId: alert.userId,
      personUserIds: [alert.actorUser?.id ?? null],
    }) : new Map<string, string | null>()
    const assigner = (alert.actorUser?.id ? names.get(alert.actorUser.id) : null) ?? 'Someone'
    const copyValues: Record<string, string | number> = { actor: assigner }
    if (alert.task.title) copyValues.title = alert.task.title
    return {
      alert,
      body: alert.task.title ? `${assigner} assigned “${alert.task.title}” to you` : `${assigner} assigned work to you`,
      bodyCopyKey: alert.task.title ? 'workAssignedBody' : 'workAssignedUntitledBody',
      copyValues,
      collapseId: `task:${alert.task.id}`,
      preferences: alert.user.preferences,
      preferenceKind: 'assignedWork',
      surface: { kind: 'project_board', projectId: alert.task.projectId },
      title: 'Work assigned to you',
      titleCopyKey: 'workAssignedTitle',
      url: `/projects/${alert.task.projectId}/board`,
    }
  }

  if (alert.kind === 'knowledge_published') {
    const page = alert.knowledgePage
    if (!page || !alert.projectId || page.status !== 'published' || page.deletedAt || page.organizationId !== alert.organizationId) return null
    // A background delivery has no request identity, so it is the one explicit
    // stored-identity revalidation path. It still calls fresh UOA `/org/me`;
    // revocation suppresses the title-bearing notification before delivery.
    const accessPrisma = prisma as unknown as PrismaClient
    const liveEntitlements = await resolveLiveEntitlements(accessPrisma, {
      allowStoredIdentity: true,
      organizationId: alert.organizationId,
      userId: alert.userId,
    })
    // The page is its space's team's; it is read inside that team.
    const teamId = await resolveKnowledgeSpaceTeamId(accessPrisma, {
      organizationId: alert.organizationId,
      spaceId: page.spaceId,
    })
    const [projectMembership, viewer, disclosureViewer, versions] = await Promise.all([
      prisma.projectMember.findFirst({
        where: { projectId: page.projectId, userId: alert.userId },
        select: { id: true },
      }),
      loadSpaceViewer(accessPrisma, alert.organizationId, { actorId: alert.userId, actorType: 'user' }, {
        liveEntitlements,
        teamId,
      }),
      resolveDisclosureViewer(accessPrisma, alert.organizationId, alert.userId, {
        allowStoredUoaIdentity: true,
        liveEntitlements,
        teamId,
      }),
      prisma.knowledgePageVersion.findMany({
        where: { pageId: page.id },
        select: {
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
        },
      }),
    ])
    const readable = canReadSpace({
      ...page.space,
      memberAgentIds: [],
      memberUserIds: page.space.members.flatMap((member) => member.userId ? [member.userId] : []),
    }, viewer)
    if (!readable || !versions.every((version) => canReadKnowledgePageVersion(version, disclosureViewer))) return null
    const names = await currentTeamPersonNames(prisma, {
      organizationId: alert.organizationId,
      teamId,
      readerUserId: alert.userId,
      personUserIds: [alert.actorUser?.id ?? null],
    })
    const publisher = (alert.actorUser?.id ? names.get(alert.actorUser.id) : null) ?? 'Someone'
    const projectDestination = projectMembership
      ? `/projects/${page.projectId}/docs?spaceId=${page.spaceId}&pageId=${page.id}`
      : `/knowledge-base?spaceId=${page.spaceId}&pageId=${page.id}`
    return {
      alert,
      body: `${publisher} published “${page.title}”`,
      bodyCopyKey: 'knowledgePublishedBody',
      copyValues: { actor: publisher, title: page.title },
      collapseId: `knowledge:${page.id}`,
      preferences: alert.user.preferences,
      preferenceKind: 'publishedKnowledge',
      surface: { kind: 'knowledge_space', spaceId: page.spaceId },
      title: 'New knowledge published',
      titleCopyKey: 'knowledgePublishedTitle',
      url: projectDestination,
    }
  }

  if (alert.kind === 'call_missed') {
    const call = alert.call
    if (!call || !alert.channelId || !alert.threadId) return null
    if (!await hasCurrentTeamEntitlement(prisma, alert.organizationId,
      call.channel.project?.teamId ?? call.channel.teamId, alert.userId)) return null
    const teamId = call.channel.project?.teamId ?? call.channel.teamId
    const names = teamId ? await currentTeamPersonNames(prisma, {
      organizationId: alert.organizationId,
      teamId,
      readerUserId: alert.userId,
      personUserIds: [call.startedBy.id],
    }) : new Map<string, string | null>()
    const caller = names.get(call.startedBy.id) ?? 'Someone'
    return {
      alert,
      body: `${caller} called in ${call.channel.label}`,
      bodyCopyKey: 'missedCallBody',
      copyValues: { actor: caller, channel: call.channel.label },
      collapseId: `call:${call.id}`,
      preferences: alert.user.preferences,
      preferenceKind: 'incomingCalls',
      surface: { kind: 'channel', channelId: call.channel.id, rootMessageId: null, threadId: alert.threadId },
      title: 'Missed call',
      titleCopyKey: 'missedCallTitle',
      url: `/channels/${call.channel.id}?incomingCall=${call.id}`,
    }
  }

  return null
}

export const handleAttentionDispatch = async (
  deps: AttentionDispatchDeps,
  payload: AttentionDispatchJobPayload,
): Promise<PushDispatchSummary> => {
  const summary: PushDispatchSummary = { failed: 0, pruned: 0, sent: 0 }
  const resolved = await resolveAttention(deps.prisma, payload)
  if (!resolved) return summary
  const now = deps.now?.() ?? new Date()
  if (shouldSuppressPushForPreferences(resolved.preferences, now, resolved.preferenceKind)) {
    return summary
  }

  const { apnsCreds, fcmCreds } = await loadPushCredentials(deps)
  if (!apnsCreds && !fcmCreds && !deps.webPush) return summary
  const badge = await loadPushBadgeCount(deps.prisma, {
    organizationId: resolved.alert.organizationId,
    userId: resolved.alert.userId,
  })
  const notification: PushPayload = {
    badge,
    body: resolved.body,
    collapseId: resolved.collapseId,
    data: { alertId: resolved.alert.id, kind: resolved.alert.kind, url: resolved.url },
    title: resolved.title,
  }
  return deliverToRecipients({
    apnsCreds,
    fcmCreds,
    ...(deps.senders ? { senders: deps.senders } : {}),
    ...(deps.webPush ? { webPush: deps.webPush } : {}),
    deepLinkUrl: resolved.url,
    messageId: null,
    // The durable alert row is the notification, and `attention:<alertId>` is
    // already this topic's enqueue key, so a redelivered job claims nothing new.
    notificationKey: `push:attention:${resolved.alert.id}`,
    now: deps.now ?? (() => new Date()),
    organizationId: resolved.alert.organizationId,
    payload: notification,
    payloadForLocale: (locale) => ({
      ...notification,
      body: formatPushCopy(locale, resolved.bodyCopyKey, resolved.copyValues),
      title: formatPushCopy(locale, resolved.titleCopyKey),
    }),
    prisma: deps.prisma,
    recipientIds: [resolved.alert.userId],
    retryDelayMs: deps.retryDelayMs ?? defaultPushRetryDelayMs,
    surface: resolved.surface,
  })
}
