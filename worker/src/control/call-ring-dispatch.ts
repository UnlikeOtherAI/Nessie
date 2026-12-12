import type { PushAuthorityDeps, PushRecipientContext } from './push-recipient-authority.js'
import type { PrismaClient } from '@prisma/client'
import {
  issueCallActionToken, callActionTargetDigest,
} from '@nessie/team-admin'
import type {
  CallRingCancelJobPayload,
  CallRingDispatchJobPayload,
} from '@nessie/schemas'
import type { PushPayload, WebPushCredentials } from '@nessie/push'
import type { UiLanguage } from '@nessie/schemas'

import { shouldSuppressPushForPreferences } from './push-preferences.js'
import { defaultPushRetryDelayMs } from './push-retry.js'
import { formatPushCopy } from './push-notification-copy.js'
import {
  deliverToRecipients,
  loadPushCredentials,
  type PushDeliveryPrisma,
  type PushDispatchSummary,
  type PushSenders,
} from './push-delivery-core.js'

const CALL_PUSH_PROTOCOL_VERSION = '1'
const CALL_PUSH_CATEGORY = 'incoming-calls'

export type CallRingDispatchPrisma = PushDeliveryPrisma & Pick<
  PrismaClient,
  'call' | 'channelMember' | 'organizationMember' | 'user'
>

export type CallRingDispatchDeps = PushAuthorityDeps & {
  authSecret: string
  encryptionKeyRing: import('@nessie/runtime').EncryptionKeyRingInput
  now?: () => Date
  prisma: CallRingDispatchPrisma
  retryDelayMs?: (completedAttempt: number) => number
  senders?: PushSenders
  webPush?: WebPushCredentials
}

type CallPushContext = {
  callId: string
  inviteId: string
  targetDigest: string
  channelId: string
  channelLabel: string
  meetingUri: string | null
  organizationId: string
  revision: number
  ringExpiresAt: Date | null
  startedByUserId: string
  startedByDisplayName: string
  status: string
  inviteState: string
  userId: string
  userPreferences: unknown
}

const emptySummary = (): PushDispatchSummary => ({ failed: 0, pruned: 0, sent: 0 })

const loadCallPushContext = async (
  prisma: CallRingDispatchPrisma,
  input: { callId: string; userId: string },
): Promise<CallPushContext | null> => {
  const call = await prisma.call.findUnique({
    where: { id: input.callId },
    select: {
      channel: { select: { id: true, label: true, organizationId: true } },
      id: true,
      channelId: true, startedById: true, startedAt: true, provider: true, roomId: true,
      participants: { where: { userId: input.userId, inviteState: { not: null } }, select: { id: true, inviteState: true } },
      meetingUri: true,
      revision: true,
      ringExpiresAt: true,
      startedBy: { select: { id: true } },
      status: true,
    },
  })
  if (!call) return null
  const [invite] = call.participants
  if (!invite || !invite.inviteState || call.participants.length !== 1) return null
  const organization = await prisma.organization.findUnique({ where: { id: call.channel.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return null
  const [membership, channelMembership, user] = await Promise.all([
    organization.externalOrgId ? Promise.resolve(true) : prisma.organizationMember.findFirst({
      where: {
        deactivatedAt: null,
        organizationId: call.channel.organizationId,
        userId: input.userId,
      },
      select: { id: true },
    }),
    prisma.channelMember.findFirst({
      where: { channelId: call.channel.id, userId: input.userId },
      select: { id: true },
    }),
    prisma.user.findUnique({ where: { id: input.userId }, select: { preferences: true } }),
  ])
  if (!membership || !channelMembership || !user) return null

  return {
    callId: call.id,
    inviteId: invite.id,
    targetDigest: callActionTargetDigest(call),
    channelId: call.channel.id,
    channelLabel: call.channel.label,
    meetingUri: call.meetingUri,
    organizationId: call.channel.organizationId,
    revision: call.revision,
    ringExpiresAt: call.ringExpiresAt,
    startedByUserId: call.startedBy.id,
    startedByDisplayName: '',
    status: call.status,
    inviteState: invite.inviteState,
    userId: input.userId,
    userPreferences: user.preferences,
  }
}

const ringPath = (context: CallPushContext): string =>
  `/channels/${context.channelId}?incomingCall=${context.callId}`

const nativeRingPayload = (context: CallPushContext, locale: UiLanguage = 'en-GB'): PushPayload => ({
  body: formatPushCopy(locale, 'incomingCallBody', { actor: context.startedByDisplayName, channel: context.channelLabel }),
  category: CALL_PUSH_CATEGORY,
  collapseId: context.callId,
  data: {
    callId: context.callId,
    kind: 'call.ring',
    path: ringPath(context),
    revision: String(context.revision),
    version: CALL_PUSH_PROTOCOL_VERSION,
  },
  priority: 'high',
  title: formatPushCopy(locale, 'incomingCallTitle'),
})

const webRingPayload = (
  context: CallPushContext, recipient: PushRecipientContext, authSecret: string,
): Record<string, string> => {
  if (!context.ringExpiresAt || !recipient.teamId || !recipient.actionSource) return {}
  const expiresAt = Math.floor(Math.min(context.ringExpiresAt.getTime(),
    recipient.recheckBy?.getTime() ?? Infinity) / 1000)
  const source = recipient.actionSource
  const teamId = recipient.teamId
  const token = (action: 'accept' | 'decline') => issueCallActionToken({ action,
    callId: context.callId, inviteId: context.inviteId, revision: context.revision,
    organizationId: context.organizationId, teamId, userId: context.userId,
    endpointKind: source.kind, endpointId: source.id, sourceDigest: source.digest,
    targetDigest: context.targetDigest, expiresAt,
  }, authSecret)
  return { acceptToken: token('accept'), declineToken: token('decline') }
}

const cancelPayload = (context: CallPushContext): PushPayload => ({
  body: '',
  category: CALL_PUSH_CATEGORY,
  collapseId: context.callId,
  data: {
    callId: context.callId,
    kind: 'call.cancel',
    path: ringPath(context),
    revision: String(context.revision),
    version: CALL_PUSH_PROTOCOL_VERSION,
  },
  priority: 'high',
  title: '',
})

const deliver = async (
  deps: CallRingDispatchDeps,
  context: CallPushContext,
  kind: 'ring' | 'cancel',
  payload: PushPayload,
  webPayload?: PushPayload,
): Promise<PushDispatchSummary> => {
  const { apnsCreds, fcmCreds } = await loadPushCredentials(deps)
  if (!apnsCreds && !fcmCreds && !deps.webPush) return emptySummary()
  return deliverToRecipients({
    authorizeRecipient: async () => {
      const current = await loadCallPushContext(deps.prisma, { callId: context.callId, userId: context.userId })
      return Boolean(current && current.organizationId === context.organizationId
        && current.targetDigest === context.targetDigest && current.inviteId === context.inviteId
        && (kind === 'cancel' || current.status === 'ringing' && current.inviteState === 'ringing'
          && current.ringExpiresAt && current.ringExpiresAt.getTime() > (deps.now?.() ?? new Date()).getTime()))
    },
    humanAuthorityAdmission: deps.humanAuthorityAdmission,
    personDisplays: deps.personDisplays,
    apnsCreds,
    bypassSurfaceSuppression: true,
    deepLinkUrl: ringPath(context),
    fcmCreds,
    messageId: null,
    // The invitee's ring (and its cancel) at this call revision is the
    // notification; both topics already enqueue once per (call, user), so a
    // redelivered job re-derives the same key and rings nothing twice, while a
    // later revision is a genuinely different notification and still rings.
    notificationKey: `push:call:${kind}:${context.callId}:${context.userId}:${context.revision}`,
    now: deps.now ?? (() => new Date()),
    organizationId: context.organizationId,
    payload,
    ...(kind === 'ring' ? { payloadForLocale: (locale: UiLanguage) => nativeRingPayload(context, locale) } : {}),

    prisma: deps.prisma,
    recipientIds: [context.userId],
    retryDelayMs: deps.retryDelayMs ?? defaultPushRetryDelayMs,
    ...(deps.senders ? { senders: deps.senders } : {}),
    surface: { kind: 'channel', channelId: context.channelId, threadId: '', rootMessageId: null },
    ...(kind === 'ring' ? { payloadForRecipient: async (recipient, current, locale) => ({ ...current,
      data: { ...current.data, ...webRingPayload(context, recipient, deps.authSecret) },
      body: formatPushCopy(locale, 'incomingCallBody', {
        actor: await recipient.personName(context.startedByUserId) ?? formatPushCopy(locale, 'someone'),
        channel: context.channelLabel,
      }),
    }) } : {}),
    ...(deps.webPush ? { webPush: deps.webPush } : {}),
    ...(webPayload ? { webPayload } : {}),
  })
}

/** Deliver one invitee's call ring after rechecking membership and preferences. */
export const handleCallRingDispatch = async (
  deps: CallRingDispatchDeps,
  payload: CallRingDispatchJobPayload,
): Promise<PushDispatchSummary> => {
  const context = await loadCallPushContext(deps.prisma, payload)
  const now = deps.now?.() ?? new Date()
  if (
    !context
    || context.status !== 'ringing'
    || context.inviteState !== 'ringing'
    || !context.meetingUri
    || !context.ringExpiresAt
    || context.ringExpiresAt <= now
    || shouldSuppressPushForPreferences(context.userPreferences, now, 'incomingCalls')
  ) return emptySummary()

  return deliver(
    deps,
    context,
    'ring',
    nativeRingPayload(context),

  )
}

/** A cancellation is silent protocol cleanup, so it still reaches a device after a preference change. */
export const handleCallRingCancel = async (
  deps: CallRingDispatchDeps,
  payload: CallRingCancelJobPayload,
): Promise<PushDispatchSummary> => {
  const context = await loadCallPushContext(deps.prisma, payload)
  if (!context) return emptySummary()
  return deliver(deps, context, 'cancel', cancelPayload(context))
}
