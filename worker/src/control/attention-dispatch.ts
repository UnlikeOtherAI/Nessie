import type { PrismaClient } from '@prisma/client'
import { canReadKnowledgePageVersion, canReadSpace, loadSpaceViewer } from '@nessie/knowledge'
import { type AttentionDispatchJobPayload } from '@nessie/schemas'
import { TeamScopeError, visibleUserAlertWhere } from '@nessie/db'
import { freshTeamAuthority, readCurrentTeamDirectory, readCurrentTeamNotificationRecipient,
  resolveDisclosureViewer, runWithCurrentTeamNotificationRecipient,
  type CurrentTeamNotificationRecipient } from '@nessie/runtime'
import type { PushPayload, WebPushCredentials } from '@nessie/push'
import { runWorkerExternalOperation } from '../authority/claim-context.js'
import { captureNotificationRecipientContent } from '../authority/notification-recipient-content.js'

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
  PrismaClient, 'knowledgePageVersion' | 'projectMember' | 'userAlert'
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

const loadRecipientAttention = async (
  prisma: AttentionDispatchPrisma,
  payload: AttentionDispatchJobPayload,
  current: CurrentTeamNotificationRecipient,
  originalRead: <T>(body: () => Promise<T>) => Promise<T>,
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
    where: { ...visibleUserAlertWhere({ organizationId: current.scope.organizationId,
      userId: current.scope.principalId, authority: current.authority }), id: payload.alertId, readAt: null },
    include: {
      call: {
        select: {
          channel: { select: { id: true, label: true } },
          id: true,
          startedById: true,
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
        select: { archivedAt: true, assigneeUserId: true, id: true, projectId: true, status: true, title: true },
      },
    },
  })
  if (!alert) return null
  const preferences = current.preferences
  const directory = alert.actorUserId || alert.kind === 'call_missed'
    ? await originalRead(readCurrentTeamDirectory) : []
  const names = new Map(directory.map(({ userId, displayName }) => [userId, displayName]))

  if (alert.kind === 'task_assigned') {
    if (!alert.task || !alert.task.projectId || alert.task.assigneeUserId !== alert.userId
      || alert.task.archivedAt || TERMINAL_TASK_STATUSES.has(alert.task.status)) return null
    const projectMembership = await prisma.projectMember.findFirst({
      where: { projectId: alert.task.projectId, userId: alert.userId },
      select: { id: true },
    })
    if (!projectMembership) return null
    const assigner = alert.actorUserId ? names.get(alert.actorUserId) ?? 'Unavailable person' : 'Someone'
    const copyValues: Record<string, string | number> = { actor: assigner }
    if (alert.task.title) copyValues.title = alert.task.title
    return {
      alert,
      body: alert.task.title ? `${assigner} assigned “${alert.task.title}” to you` : `${assigner} assigned work to you`,
      bodyCopyKey: alert.task.title ? 'workAssignedBody' : 'workAssignedUntitledBody',
      copyValues,
      collapseId: `task:${alert.task.id}`,
      preferences,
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
    const accessPrisma = prisma as unknown as PrismaClient
    const [projectMembership, viewer, disclosureViewer, versions] = await Promise.all([
      prisma.projectMember.findFirst({
        where: { projectId: page.projectId, userId: alert.userId },
        select: { id: true },
      }),
      originalRead(() => loadSpaceViewer(accessPrisma, alert.organizationId, { actorId: alert.userId, actorType: 'user' })),
      originalRead(() => resolveDisclosureViewer(accessPrisma, alert.organizationId, alert.userId)),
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
    const publisher = alert.actorUserId ? names.get(alert.actorUserId) ?? 'Unavailable person' : 'Someone'
    const projectDestination = projectMembership
      ? `/projects/${page.projectId}/docs?spaceId=${page.spaceId}&pageId=${page.id}`
      : `/knowledge-base?spaceId=${page.spaceId}&pageId=${page.id}`
    return {
      alert,
      body: `${publisher} published “${page.title}”`,
      bodyCopyKey: 'knowledgePublishedBody',
      copyValues: { actor: publisher, title: page.title },
      collapseId: `knowledge:${page.id}`,
      preferences,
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
    const caller = names.get(call.startedById) ?? 'Unavailable person'
    return {
      alert,
      body: `${caller} called in ${call.channel.label}`,
      bodyCopyKey: 'missedCallBody',
      copyValues: { actor: caller, channel: call.channel.label },
      collapseId: `call:${call.id}`,
      preferences,
      preferenceKind: 'incomingCalls',
      surface: { kind: 'channel', channelId: call.channel.id, rootMessageId: null, threadId: alert.threadId },
      title: 'Missed call',
      titleCopyKey: 'missedCallTitle',
      url: `/channels/${call.channel.id}?incomingCall=${call.id}`,
    }
  }

  return null
}

type RecipientAttention = NonNullable<Awaited<ReturnType<typeof loadRecipientAttention>>>
type ResolvedAttention = RecipientAttention & { badge: number; recipient: CurrentTeamNotificationRecipient }

/** The original registered recipient, rather than the author, owns every title-bearing read. */
export const resolveAttention = async (
  prisma: AttentionDispatchPrisma,
  payload: AttentionDispatchJobPayload,
  retainedRecipient?: CurrentTeamNotificationRecipient,
): Promise<ResolvedAttention | null> => {
  try {
    return await runWorkerExternalOperation(async () => {
      const original = await freshTeamAuthority()
      const locator = await prisma.userAlert.findFirst({ where: { id: payload.alertId, readAt: null },
        select: { organizationId: true, teamId: true, userId: true } })
      await freshTeamAuthority()
      if (!locator || locator.organizationId !== original.scope.organizationId
        || locator.teamId !== original.scope.teamId) return null
      const recipient = retainedRecipient ?? await readCurrentTeamNotificationRecipient(locator.userId)
      if (!recipient || recipient.scope.principalId !== locator.userId
        || recipient.scope.organizationId !== locator.organizationId
        || recipient.scope.teamId !== locator.teamId) return null
      return runWithCurrentTeamNotificationRecipient(recipient, async (current) => {
        const content = captureNotificationRecipientContent()
        const resolved = await loadRecipientAttention(content.prisma, payload, current, content.run)
        if (!resolved) return null
        const badge = await loadPushBadgeCount(content.prisma, { organizationId: locator.organizationId,
          userId: locator.userId, authority: current.authority })
        const stillVisible = await content.prisma.userAlert.findFirst({
          where: { ...visibleUserAlertWhere({ organizationId: locator.organizationId,
            userId: locator.userId, authority: current.authority }), id: payload.alertId, readAt: null },
          select: { id: true },
        })
        return stillVisible ? { ...resolved, badge, recipient } : null
      })
    })
  } catch (error) {
    if (error instanceof TeamScopeError) return null
    throw error
  }
}

const attentionContentFingerprint = (resolved: RecipientAttention): string => JSON.stringify([
  resolved.alert.id, resolved.alert.kind, resolved.body, resolved.title, resolved.url, resolved.collapseId,
  resolved.surface, resolved.bodyCopyKey, resolved.titleCopyKey, resolved.copyValues,
])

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
  const notification: PushPayload = {
    badge: resolved.badge,
    body: resolved.body,
    collapseId: resolved.collapseId,
    data: { alertId: resolved.alert.id, kind: resolved.alert.kind, url: resolved.url },
    title: resolved.title,
  }
  return deliverToRecipients({
    admission: { kind: 'human', preferenceKind: resolved.preferenceKind, revalidateRecipient: async (userId) => {
      const current = await resolveAttention(deps.prisma, payload, resolved.recipient)
      return current?.alert.userId === userId
        && attentionContentFingerprint(current) === attentionContentFingerprint(resolved)
    } },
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
