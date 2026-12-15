import type { PrismaClient } from '@prisma/client'
import type { PushPayload, WebPushCredentials } from '@nessie/push'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { supervisedConversationPath, type SupervisorConcernPushJobPayload, type UiLanguage } from '@nessie/schemas'

import { formatPushCopy } from './push-notification-copy.js'
import { shouldSuppressPushForPreferences } from './push-preferences.js'
import type { PushAuthorityDeps } from './push-recipient-authority.js'
import { defaultPushRetryDelayMs } from './push-retry.js'
import {
  deliverToRecipients, loadPushCredentials, type PushDispatchSummary, type PushSenders,
} from './push-delivery-core.js'

/*
 * The ring for a `supervisor_concern` row (docs/standards/safeguarding-review.md
 * → "Tell a supervisor"). The row is the alert; this only rings the admin's
 * devices, so an admin with push off, in focus or in quiet hours still has it
 * on the bell. The copy is generic by design: it reaches a lock screen, so it
 * names no person, conversation or reason.
 */

export const buildSupervisorConcernPush = (
  input: { memberUserId: string; threadId: string; concernId: string },
  locale: UiLanguage = 'en-GB',
): PushPayload => ({
  title: formatPushCopy(locale, 'supervisorConcernTitle'),
  body: formatPushCopy(locale, 'supervisorConcernBody'),
  data: { url: supervisedConversationPath(input.memberUserId, input.threadId) },
  collapseId: `supervisor-concern:${input.concernId}`,
})

export type SupervisorConcernPushDeps = PushAuthorityDeps & {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRingInput
  webPush?: WebPushCredentials
  senders?: PushSenders
  now?: () => Date
  retryDelayMs?: (completedAttempt: number) => number
}

export const handleSupervisorConcernPush = async (
  deps: SupervisorConcernPushDeps,
  payload: SupervisorConcernPushJobPayload,
): Promise<PushDispatchSummary> => {
  const summary: PushDispatchSummary = { sent: 0, failed: 0, pruned: 0 }
  const alert = await deps.prisma.userAlert.findUnique({
    where: { userId_eventKey: { userId: payload.userId, eventKey: payload.eventKey } },
    select: { kind: true, organizationId: true, readAt: true,
      supervisorConcern: { select: { id: true, teamId: true, threadId: true, memberUserId: true } } },
  })
  const concern = alert?.supervisorConcern
  if (!alert || alert.kind !== 'supervisor_concern' || alert.organizationId !== payload.organizationId
    || alert.readAt || !concern || concern.id !== payload.concernId) return summary
  const { apnsCreds, fcmCreds } = await loadPushCredentials(deps)
  if (!apnsCreds && !fcmCreds && !deps.webPush) return summary
  const admin = await deps.prisma.user.findUnique({ where: { id: payload.userId }, select: { preferences: true } })
  const now = deps.now?.() ?? new Date()
  if (!admin || shouldSuppressPushForPreferences(admin.preferences, now, 'supervisorConcerns')) return summary
  const content = { memberUserId: concern.memberUserId, threadId: concern.threadId, concernId: concern.id }
  return deliverToRecipients({
    humanAuthorityAdmission: deps.humanAuthorityAdmission,
    personDisplays: deps.personDisplays,
    prisma: deps.prisma,
    apnsCreds,
    fcmCreds,
    ...(deps.webPush ? { webPush: deps.webPush } : {}),
    ...(deps.senders ? { senders: deps.senders } : {}),
    retryDelayMs: deps.retryDelayMs ?? defaultPushRetryDelayMs,
    payload: buildSupervisorConcernPush(content),
    payloadForLocale: (locale) => buildSupervisorConcernPush(content, locale),
    recipientIds: [payload.userId],
    organizationId: payload.organizationId,
    deepLinkUrl: supervisedConversationPath(concern.memberUserId, concern.threadId),
    messageId: null,
    notificationKey: `push:${payload.eventKey}`,
    // No push surface names the supervisors' reader; the surface below is never read.
    bypassSurfaceSuppression: true,
    // The receiving endpoint must prove, live, an admin of the concern's team.
    authorityTarget: { kind: 'supervisor_concern', concernId: concern.id, teamId: concern.teamId },
    surface: { kind: 'ops_usage' },
    now: deps.now ?? (() => new Date()),
  })
}
