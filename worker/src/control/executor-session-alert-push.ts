import type { PrismaClient } from '@prisma/client'
import type { PushPayload, WebPushCredentials } from '@nessie/push'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  ExecutorSessionAlertMetadataSchema,
  type ExecutorSessionAlertJobPayload, type ExecutorSessionAlertReason, type UiLanguage,
} from '@nessie/schemas'

import { formatPushCopy, type PushCopyKey } from './push-notification-copy.js'
import { shouldSuppressPushForPreferences } from './push-preferences.js'
import type { PushAuthorityDeps } from './push-recipient-authority.js'
import { defaultPushRetryDelayMs } from './push-retry.js'
import {
  deliverToRecipients, loadPushCredentials, type PushDispatchSummary, type PushSenders,
} from './push-delivery-core.js'

/*
 * A coding session's alert rings its owner's devices
 * (docs/executor-protocol/live-sessions.md → "Alerts"). The API wrote the bell
 * row in the report's own transaction and queued this job beside it; the row
 * is the alert, and this is only the ring, so a person with no device, or one
 * who silenced coding sessions, still finds it on the bell.
 *
 * The job re-reads the row and its session before it rings: a wait answered
 * before the job ran rings nothing. The copy is generic by design — it reaches
 * a lock screen, so it names no session, computer or request.
 */

const TITLES: Readonly<Record<ExecutorSessionAlertReason, PushCopyKey>> = {
  waiting: 'codingSessionWaitingTitle',
  turn_finished: 'codingSessionTurnTitle',
  failed: 'codingSessionFailedTitle',
  closed: 'codingSessionClosedTitle',
}

export const buildExecutorSessionAlertPush = (
  input: { reason: ExecutorSessionAlertReason; executorId: string; sessionId: string },
  locale: UiLanguage = 'en-GB',
): PushPayload => {
  const path = `/dev/${input.executorId}/${input.sessionId}`
  return {
    title: formatPushCopy(locale, TITLES[input.reason]),
    body: formatPushCopy(locale, 'codingSessionBody'),
    data: { url: path },
    // A later alert of the same session replaces the earlier one on the device.
    collapseId: `coding-session:${input.sessionId}`,
  }
}

export type ExecutorSessionAlertPushDeps = PushAuthorityDeps & {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  webPush?: WebPushCredentials
  senders?: PushSenders
  now?: () => Date
  retryDelayMs?: (completedAttempt: number) => number
}

/** Whether the alert still stands: its row exists, and a wait is still waiting. */
const standingAlert = async (prisma: PrismaClient, payload: ExecutorSessionAlertJobPayload) => {
  const alert = await prisma.userAlert.findUnique({
    where: { userId_eventKey: { userId: payload.userId, eventKey: payload.eventKey } },
    select: { readAt: true, metadata: true, organizationId: true, kind: true,
      executorId: true, executorSessionId: true,
      executorHostSession: { select: { pendingKind: true, pendingAnswerable: true } } },
  })
  if (!alert || alert.kind !== 'executor_session' || alert.organizationId !== payload.organizationId
    || alert.executorId !== payload.executorId || alert.executorSessionId !== payload.sessionId) return null
  const metadata = ExecutorSessionAlertMetadataSchema.safeParse(alert.metadata)
  if (!metadata.success || metadata.data.reason !== payload.reason) return null
  if (metadata.data.reason === 'waiting' && (alert.readAt
    || !alert.executorHostSession?.pendingKind || !alert.executorHostSession.pendingAnswerable)) return null
  return metadata.data
}

/** The `executor.session.alert` job: one ring per alert, claimed per device under its event key. */
export const handleExecutorSessionAlertPush = async (
  deps: ExecutorSessionAlertPushDeps,
  payload: ExecutorSessionAlertJobPayload,
): Promise<PushDispatchSummary> => {
  const summary: PushDispatchSummary = { sent: 0, failed: 0, pruned: 0 }
  const metadata = await standingAlert(deps.prisma, payload)
  if (!metadata) return summary
  const { apnsCreds, fcmCreds } = await loadPushCredentials(deps)
  if (!apnsCreds && !fcmCreds && !deps.webPush) return summary
  const owner = await deps.prisma.user.findUnique({ where: { id: payload.userId }, select: { preferences: true } })
  const now = deps.now?.() ?? new Date()
  if (!owner || shouldSuppressPushForPreferences(owner.preferences, now, 'codingSessions')) return summary
  const content = { reason: payload.reason, executorId: payload.executorId, sessionId: payload.sessionId }
  return deliverToRecipients({
    humanAuthorityAdmission: deps.humanAuthorityAdmission,
    personDisplays: deps.personDisplays,
    prisma: deps.prisma,
    apnsCreds,
    fcmCreds,
    ...(deps.webPush ? { webPush: deps.webPush } : {}),
    ...(deps.senders ? { senders: deps.senders } : {}),
    retryDelayMs: deps.retryDelayMs ?? defaultPushRetryDelayMs,
    payload: buildExecutorSessionAlertPush(content),
    payloadForLocale: (locale) => buildExecutorSessionAlertPush(content, locale),
    recipientIds: [payload.userId],
    organizationId: payload.organizationId,
    deepLinkUrl: `/dev/${payload.executorId}/${payload.sessionId}`,
    messageId: null,
    notificationKey: `push:${payload.eventKey}`,
    // No push surface names a session page; the surface below is never read.
    bypassSurfaceSuppression: true,
    authorityTarget: { kind: 'executor_session', executorId: payload.executorId,
      sessionId: payload.sessionId, teamId: metadata.teamId },
    surface: { kind: 'ops_usage' },
    now: deps.now ?? (() => new Date()),
  })
}
