import type { PushAuthorityDeps } from './push-recipient-authority.js'
import type { PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { QueueRetryAfterError, type PgRealtimeTransport } from '@nessie/runtime'
import { parseOrganizationId, parseUserId, type AttentionDispatchJobPayload } from '@nessie/schemas'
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
  | 'productAccountLink' | 'projectMember' | 'team' | 'userAlert'
>

export type AttentionDispatchDeps = PushAuthorityDeps & {
  encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput
  now?: () => Date
  prisma: AttentionDispatchPrisma
  /** Publishes the row's `alert.created`. Absent in a test that only checks the push. */
  realtimeTransport?: Pick<PgRealtimeTransport, 'publishWs'>
  retryDelayMs?: (completedAttempt: number) => number
  senders?: PushSenders
  webPush?: WebPushCredentials
}

const TERMINAL_TASK_STATUSES = new Set(['done', 'cancelled'])
const DUE_TASK_CLOSED_STATUSES = new Set(['done', 'cancelled', 'failed'])
/** How long an approval push waits for its card to be written before it settles for the origin room. */
const APPROVAL_CARD_WAIT_MS = 2 * 60_000
const APPROVAL_CARD_RETRY_MS = 3_000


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

type ResolvedAttention = {
  alert: LoadedAlert
  personUserId: string | null
  bodyCopyKey: PushCopyKey
  copyValues: Record<string, string | number>
  collapseId: string
  preferences: unknown
  preferenceKind: 'assignedWork' | 'incomingCalls' | 'publishedKnowledge'
  surface:
    | { kind: 'channel'; channelId: string; rootMessageId: null; threadId: string }
    | { kind: 'project_board'; projectId: string }
    | { kind: 'knowledge_space'; spaceId: string }
    | { kind: 'ops_usage' }
  /** No push surface names the destination page, so nobody is held back as already looking. */
  bypassSurfaceSuppression?: true
  /** The team the destination belongs to, for a surface that names none. */
  authorityTeamId?: string
  /** The card the push opens: the recipient must be able to read it. */
  messageId?: string
  title: string
  titleCopyKey: PushCopyKey
  url: string
}

const loadAlert = (prisma: AttentionDispatchPrisma, payload: AttentionDispatchJobPayload) =>
  prisma.userAlert.findFirst({
    where: { id: payload.alertId, readAt: null },
    include: {
      approvalRequest: {
        select: { channelId: true, createdAt: true, expiresAt: true, id: true, organizationId: true, status: true },
      },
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
        select: {
          archivedAt: true, assigneeUserId: true, clientReference: true, id: true, organizationId: true,
          projectId: true, remindAt: true, status: true, teamId: true, title: true,
        },
      },
      user: { select: { preferences: true } },
    },
  })

type LoadedAlert = NonNullable<Awaited<ReturnType<typeof loadAlert>>>

/**
 * The conversation an approval's card is waiting in, for this recipient: their
 * own assistant's copy when they were given one (they could not read the room
 * it came from), else the room itself. Bounded to those channels and to
 * messages written since the request, so the metadata match never scans the
 * organisation's history.
 */
const findApprovalCard = async (
  prisma: AttentionDispatchPrisma,
  approval: { channelId: string | null; createdAt: Date; id: string; organizationId: string },
  userId: string,
): Promise<{ channelId: string; messageId: string; threadId: string } | null> => {
  const cards = await prisma.message.findMany({
    where: {
      createdAt: { gte: approval.createdAt },
      deletedAt: null,
      metadata: { equals: approval.id, path: ['approvalGate', 'approvalId'] },
      thread: { channel: { organizationId: approval.organizationId, OR: [
        ...(approval.channelId ? [{ id: approval.channelId }] : []),
        { members: { some: { userId } }, systemChannelType: 'personal_assistant' },
      ] } },
    },
    select: { id: true, threadId: true, thread: { select: { channelId: true } } },
    orderBy: { createdAt: 'asc' },
    take: 10,
  })
  const card = cards.find(row => row.thread.channelId !== approval.channelId) ?? cards[0]
  return card ? { channelId: card.thread.channelId, messageId: card.id, threadId: card.threadId } : null
}

const resolveApprovalPush = async (
  prisma: AttentionDispatchPrisma,
  alert: LoadedAlert,
  now: Date,
): Promise<ResolvedAttention | null> => {
  const approval = alert.approvalRequest
  if (!approval || approval.status !== 'pending' || approval.organizationId !== alert.organizationId
    || approval.expiresAt <= now) return null
  const card = await findApprovalCard(prisma, approval, alert.userId)
  if (!card) {
    // The card is written just after the bell row; a request with no card yet
    // is asked again shortly rather than ringing toward a room the person may
    // not be able to open.
    if (now.getTime() - approval.createdAt.getTime() < APPROVAL_CARD_WAIT_MS) {
      throw new QueueRetryAfterError('The approval card is not written yet.', APPROVAL_CARD_RETRY_MS,
        { reason: 'approval_card_pending' })
    }
    return null
  }
  // Generic on purpose: what waits for approval never reaches a lock screen.
  return {
    alert,
    personUserId: null,
    bodyCopyKey: 'approvalRequestedBody',
    copyValues: {},
    collapseId: `approval:${approval.id}`,
    preferences: alert.user.preferences,
    preferenceKind: 'assignedWork',
    surface: { kind: 'channel', channelId: card.channelId, rootMessageId: null, threadId: card.threadId },
    messageId: card.messageId,
    title: 'Approval needed',
    titleCopyKey: 'approvalRequestedTitle',
    url: `/channels/${card.channelId}`,
  }
}

/** Mirrors the bell's `task_due` arm: still theirs, still open, still due. */
const resolveTaskDuePush = async (
  prisma: AttentionDispatchPrisma,
  alert: LoadedAlert,
  now: Date,
): Promise<ResolvedAttention | null> => {
  const task = alert.task
  if (!task || task.assigneeUserId !== alert.userId || task.organizationId !== alert.organizationId
    || task.archivedAt || !task.clientReference || DUE_TASK_CLOSED_STATUSES.has(task.status)
    || !task.remindAt || task.remindAt > now) return null
  const teamId = task.projectId ? await projectOwningTeamId(prisma, task.projectId) : task.teamId
  // A task with no team has no team to admit the recipient in; it is never organisation-wide.
  if (!teamId) return null
  return {
    alert,
    personUserId: null,
    bodyCopyKey: 'taskDueBody',
    copyValues: {},
    collapseId: `task-due:${task.id}`,
    preferences: alert.user.preferences,
    preferenceKind: 'assignedWork',
    authorityTeamId: teamId,
    bypassSurfaceSuppression: true,
    surface: { kind: 'ops_usage' },
    title: 'Task due',
    titleCopyKey: 'taskDueTitle',
    url: `/comms/tasks/${encodeURIComponent(task.id)}`,
  }
}

const resolveAttention = async (
  prisma: AttentionDispatchPrisma,
  alert: LoadedAlert,
  now: Date,
): Promise<ResolvedAttention | null> => {
  if (!await isActiveMember(prisma, alert.organizationId, alert.userId)) return null
  if (alert.kind === 'approval_requested') return resolveApprovalPush(prisma, alert, now)
  if (alert.kind === 'task_due') return resolveTaskDuePush(prisma, alert, now)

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
      url: `/projects/${alert.task.projectId}/board`,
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

  return null
}

/**
 * `alert.created` on the recipient's own user scope: ids only, so whatever the
 * row is about stays behind the bell's entitlement-scoped read. A `mention`
 * frame is published beside its message instead, so it is skipped here. Keyed
 * on the row, so a redelivered job replays the same event rather than adding one.
 */
const publishAlertCreated = async (deps: AttentionDispatchDeps, alert: LoadedAlert): Promise<void> => {
  if (!deps.realtimeTransport || alert.kind === 'mention') return
  await deps.realtimeTransport.publishWs([
    { kind: 'user', organizationId: parseOrganizationId(alert.organizationId), userId: parseUserId(alert.userId) },
  ], {
    data: {
      alertId: alert.id,
      createdAt: alert.createdAt.toISOString(),
      kind: alert.kind,
      userId: parseUserId(alert.userId),
    },
    event: 'alert.created',
    idempotencyKey: `alert-created:${alert.id}`,
    ts: alert.createdAt.toISOString(),
  })
}

const pushAttention = async (
  deps: AttentionDispatchDeps,
  alert: LoadedAlert,
): Promise<PushDispatchSummary> => {
  const summary: PushDispatchSummary = { failed: 0, pruned: 0, sent: 0 }
  const now = deps.now?.() ?? new Date()
  const resolved = await resolveAttention(deps.prisma, alert, now)
  if (!resolved) return summary
  if (shouldSuppressPushForPreferences(resolved.preferences, now, resolved.preferenceKind)) {
    return summary
  }

  const { apnsCreds, fcmCreds } = await loadPushCredentials(deps)
  if (!apnsCreds && !fcmCreds && !deps.webPush) return summary
  const notification: PushPayload = {
    body: formatPushCopy('en-GB', resolved.bodyCopyKey, resolved.copyValues),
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
    messageId: resolved.messageId ?? null,
    ...(resolved.authorityTeamId ? { authorityTeamId: resolved.authorityTeamId } : {}),
    ...(resolved.bypassSurfaceSuppression ? { bypassSurfaceSuppression: true } : {}),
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
      body: formatPushCopy(locale, resolved.bodyCopyKey, { ...resolved.copyValues,
        actor: resolved.personUserId ? await recipient.personName(resolved.personUserId)
          ?? formatPushCopy(locale, 'someone') : formatPushCopy(locale, 'someone'),
      }),
    }),
    payloadForLocale: (locale) => ({
      ...notification,
      body: formatPushCopy(locale, resolved.bodyCopyKey, { ...resolved.copyValues,
        actor: formatPushCopy(locale, 'someone') }),
      title: formatPushCopy(locale, resolved.titleCopyKey),
    }),
    prisma: deps.prisma,
    recipientIds: [resolved.alert.userId],
    retryDelayMs: deps.retryDelayMs ?? defaultPushRetryDelayMs,
    surface: resolved.surface,
  })
}

/**
 * The one delivery of every alert row (`queueUserAlertDelivery`): the live
 * frame for any kind, then the push for the kinds that ring a phone. A failed
 * frame does not hold the push back, and is rethrown afterwards so the job
 * retries it; the push's per-endpoint claims make that retry ring nobody twice.
 */
export const handleAttentionDispatch = async (
  deps: AttentionDispatchDeps,
  payload: AttentionDispatchJobPayload,
): Promise<PushDispatchSummary> => {
  const alert = await loadAlert(deps.prisma, payload)
  if (!alert) return { failed: 0, pruned: 0, sent: 0 }
  let frameError: unknown = null
  try {
    await publishAlertCreated(deps, alert)
  } catch (error) {
    frameError = error
  }
  const summary = await pushAttention(deps, alert)
  if (frameError) throw frameError
  return summary
}
