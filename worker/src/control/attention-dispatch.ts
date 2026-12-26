import type { PushAuthorityDeps } from './push-recipient-authority.js'
import type { PrismaClient } from '@prisma/client'
import { buildEntityPath, type AttentionDispatchJobPayload, type UiLanguage } from '@nessie/schemas'
import type { PushPayload, WebPushCredentials } from '@nessie/push'

import { calendarShiftPush } from './calendar-shift-push.js'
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
  | 'agent' | 'knowledgePageVersion' | 'nessieCalendarEvent' | 'organization' | 'organizationMember'
  | 'productAccountLink' | 'projectMember' | 'scopedSetting' | 'team' | 'userAlert'
>

export type AttentionDispatchDeps = PushAuthorityDeps & {
  encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput
  now?: () => Date
  prisma: AttentionDispatchPrisma
  retryDelayMs?: (completedAttempt: number) => number
  senders?: PushSenders
  webPush?: WebPushCredentials
}

const TERMINAL_TASK_STATUSES = new Set(['done', 'cancelled'])

type AttentionAlert = NonNullable<Awaited<ReturnType<AttentionDispatchPrisma['userAlert']['findFirst']>>>

const isActiveMember = async (
  prisma: AttentionDispatchPrisma,
  organizationId: string,
  userId: string,
): Promise<boolean> => {
  const organization = await prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  // Candidate selection only. Bound recipients are admitted per endpoint.
  return Boolean(organization && (organization.externalOrgId || await prisma.organizationMember.findFirst({
    where: { organizationId, userId, deactivatedAt: null }, select: { id: true },
  })))
}

const resolveAttention = async (
  prisma: AttentionDispatchPrisma,
  payload: AttentionDispatchJobPayload,
): Promise<{
  alert: AttentionAlert
  personUserId: string | null
  bodyCopyKey: PushCopyKey
  copyValues: Record<string, string | number>
  /** Values that read differently in each language, such as a day. */
  copyValuesFor?: (locale: UiLanguage) => Record<string, string | number>
  /** The team of a source that is no channel, project or space. */
  authorityTeamId?: string
  collapseId: string
  preferences: unknown
  preferenceKind: 'assignedWork' | 'incomingCalls' | 'publishedKnowledge'
  surface:
    | { kind: 'channel'; channelId: string; rootMessageId: null; threadId: string }
    | { kind: 'project_board'; projectId: string }
    | { kind: 'knowledge_space'; spaceId: string }
    | { kind: 'ops_usage' }
  title: string
  titleCopyKey: PushCopyKey
  url: string
} | null> => {
  const alert = await prisma.userAlert.findFirst({
    where: { id: payload.alertId, readAt: null },
    include: {
      call: {
        select: {
          channel: { select: { id: true, label: true } },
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
        select: { archivedAt: true, assigneeUserId: true, id: true, projectId: true, status: true, title: true },
      },
      user: { select: { preferences: true } },
    },
  })
  if (!alert || !await isActiveMember(prisma, alert.organizationId, alert.userId)) return null

  if (alert.kind === 'task_assigned') {
    if (!alert.task || !alert.task.projectId || alert.task.assigneeUserId !== alert.userId
      || alert.task.archivedAt || TERMINAL_TASK_STATUSES.has(alert.task.status)) return null
    const projectMembership = await prisma.projectMember.findFirst({
      where: { projectId: alert.task.projectId, userId: alert.userId },
      select: { id: true },
    })
    if (!projectMembership) return null
    const copyValues: Record<string, string | number> = { actor: formatPushCopy('en-GB', 'someone') }
    if (alert.task.title) copyValues.title = alert.task.title
    const url = buildEntityPath('ticket', { id: alert.task.id, projectId: alert.task.projectId })
    if (!url) return null
    return {
      alert,
      personUserId: alert.actorUserId,
      bodyCopyKey: alert.task.title ? 'workAssignedBody' : 'workAssignedUntitledBody',
      copyValues,
      collapseId: `task:${alert.task.id}`,
      preferences: alert.user.preferences,
      preferenceKind: 'assignedWork',
      surface: { kind: 'project_board', projectId: alert.task.projectId },
      title: 'Work assigned to you',
      titleCopyKey: 'workAssignedTitle',
      url,
    }
  }

  if (alert.kind === 'knowledge_published') {
    const page = alert.knowledgePage
    if (!page || !alert.projectId || page.status !== 'published' || page.deletedAt || page.organizationId !== alert.organizationId) return null
    const projectMembership = await prisma.projectMember.findFirst({
      where: { projectId: page.projectId, userId: alert.userId }, select: { id: true },
    })
    const projectDestination = projectMembership
      ? `/projects/${page.projectId}/docs?spaceId=${page.spaceId}&pageId=${page.id}`
      : `/knowledge-base?spaceId=${page.spaceId}&pageId=${page.id}`
    return {
      alert,
      personUserId: alert.actorUserId,
      bodyCopyKey: 'knowledgePublishedBody',
      copyValues: { actor: formatPushCopy('en-GB', 'someone'), title: page.title },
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
    return {
      alert,
      personUserId: call.startedBy.id,
      bodyCopyKey: 'missedCallBody',
      copyValues: { actor: formatPushCopy('en-GB', 'someone'), channel: call.channel.label },
      collapseId: `call:${call.id}`,
      preferences: alert.user.preferences,
      preferenceKind: 'incomingCalls',
      surface: { kind: 'channel', channelId: call.channel.id, rootMessageId: null, threadId: alert.threadId },
      title: 'Missed call',
      titleCopyKey: 'missedCallTitle',
      url: `/channels/${call.channel.id}?incomingCall=${call.id}`,
    }
  }

  if (alert.kind === 'calendar_shift') {
    const push = await calendarShiftPush(prisma, alert)
    if (!push) return null
    const { teamId, ...said } = push
    return {
      ...said,
      alert,
      personUserId: alert.actorUserId,
      copyValues: {},
      authorityTeamId: teamId,
      preferences: alert.user.preferences,
      preferenceKind: 'assignedWork',
      // No push surface names the calendar; the surface below is never read.
      surface: { kind: 'ops_usage' },
      title: formatPushCopy('en-GB', said.titleCopyKey),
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
  const valuesFor = (locale: UiLanguage, actor: string): Record<string, string | number> =>
    ({ ...resolved.copyValues, ...resolved.copyValuesFor?.(locale), actor })
  const notification: PushPayload = {
    body: formatPushCopy('en-GB', resolved.bodyCopyKey, valuesFor('en-GB', formatPushCopy('en-GB', 'someone'))),
    collapseId: resolved.collapseId,
    data: { alertId: resolved.alert.id, kind: resolved.alert.kind, url: resolved.url },
    title: resolved.title,
  }
  return deliverToRecipients({
    humanAuthorityAdmission: deps.humanAuthorityAdmission,
    personDisplays: deps.personDisplays,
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
    knowledgePageId: resolved.alert.knowledgePageId,
    payloadForRecipient: async (recipient, current, locale) => ({ ...current,
      badge: recipient.entitlements.kind === 'local' ? await loadPushBadgeCount(deps.prisma, {
        organizationId: recipient.organizationId, userId: recipient.userId,
      }) : undefined,
      body: formatPushCopy(locale, resolved.bodyCopyKey, valuesFor(locale,
        (resolved.personUserId ? await recipient.personName(resolved.personUserId) : null)
          ?? formatPushCopy(locale, 'someone'))),
    }),
    payloadForLocale: (locale) => ({
      ...notification,
      body: formatPushCopy(locale, resolved.bodyCopyKey, valuesFor(locale, formatPushCopy(locale, 'someone'))),
      title: formatPushCopy(locale, resolved.titleCopyKey),
    }),
    prisma: deps.prisma,
    recipientIds: [resolved.alert.userId],
    retryDelayMs: deps.retryDelayMs ?? defaultPushRetryDelayMs,
    surface: resolved.surface,
    ...(resolved.authorityTeamId ? { authorityTeamId: resolved.authorityTeamId, bypassSurfaceSuppression: true } : {}),
  })
}
