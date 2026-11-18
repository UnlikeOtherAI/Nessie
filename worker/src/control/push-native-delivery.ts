import type { DeviceToken } from '@prisma/client'
import type { TeamInterface } from '@nessie/schemas'
import { PushRecipientDeniedError, type PushEndpointReference } from './push-recipient-authority.js'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import type { PushPayload, PushResult, ApnsCredentials, FcmCredentials } from '@nessie/push'
import { PUSH_MAX_SEND_ATTEMPTS, shouldRetryPushFailure, type PushRetryProvider } from './push-retry.js'
import { findRecipientsViewingPushSurface, type PushSurfaceTarget } from './push-surface-presence.js'
import { claimPushSend, markPushSendSent, pushEndpointKey, releasePushSendClaim,
  type PushSendClaimRef } from './push-send-claim.js'
import type { PushDeliveryPrisma, PushDispatchSummary, PushSenders } from './push-delivery-core.js'

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const delay = async (milliseconds: number): Promise<void> => {
  if (milliseconds <= 0) {
    return
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}

const resultFromError = (error: unknown): PushResult => ({
  ok: false,
  status: 0,
  deadToken: false,
  error: errorMessageOf(error),
})

const errorCodeOf = (result: PushResult): string | null => {
  if (result.ok) {
    return null
  }
  return result.error ?? `status:${result.status}`
}

type DeliveryStatus = 'sent' | 'failed' | 'dead'

const deliveryStatusOf = (result: PushResult): DeliveryStatus => {
  if (result.ok) {
    return 'sent'
  }
  return result.deadToken ? 'dead' : 'failed'
}

const sendWithRetry = async (
  input: {
    provider: PushRetryProvider
    send: () => Promise<PushResult>
    retryDelayMs: (completedAttempt: number) => number
  },
): Promise<{ attempts: number; result: PushResult }> => {
  let attempts = 0

  while (attempts < PUSH_MAX_SEND_ATTEMPTS) {
    attempts += 1
    const result = await input.send().catch(error => {
      if (error instanceof PushRecipientDeniedError || error instanceof HumanAuthorityDeferredError) throw error
      return resultFromError(error)
    })
    if (!shouldRetryPushFailure(input.provider, result, attempts)) {
      return { attempts, result }
    }
    await delay(input.retryDelayMs(attempts))
  }

  throw new Error('push retry loop exhausted without a final result')
}

type PushDeviceTokenForSend = {
  platform: 'ios' | 'android'
  token: string
  apnsEnvironment?: 'sandbox' | 'production' | null
}

type PushSendOutcome = {
  provider: PushRetryProvider
  attempts: number
  result: PushResult
}

/**
 * Which transport this token would actually be sent over, or null when the
 * deployment has no credentials for its platform. Resolved before the claim so
 * a token nothing can be sent to never burns one.
 */
const configuredTransportOf = (
  token: PushDeviceTokenForSend,
  apnsCreds: ApnsCredentials | null,
  fcmCreds: FcmCredentials | null,
): PushRetryProvider | null => {
  if (token.platform === 'ios' && apnsCreds) {
    return 'apns'
  }
  if (token.platform === 'android' && fcmCreds) {
    return 'fcm'
  }
  return null
}

const sendConfiguredToken = async (
  input: {
    apnsCreds: ApnsCredentials | null
    fcmCreds: FcmCredentials | null
    payload: () => Promise<PushPayload>
    retryDelayMs: (completedAttempt: number) => number
    senders: PushSenders
    token: PushDeviceTokenForSend
  },
): Promise<PushSendOutcome | null> => {
  if (input.token.platform === 'ios' && input.apnsCreds) {
    const apnsCreds = input.token.apnsEnvironment
      ? { ...input.apnsCreds, environment: input.token.apnsEnvironment }
      : input.apnsCreds
    return {
      provider: 'apns',
      ...(await sendWithRetry({
        provider: 'apns',
        retryDelayMs: input.retryDelayMs,
        send: async () => input.senders.sendApns(
          apnsCreds,
          { token: input.token.token },
          await input.payload(),
        ),
      })),
    }
  }

  if (input.token.platform === 'android' && input.fcmCreds) {
    const fcmCreds = input.fcmCreds
    return {
      provider: 'fcm',
      ...(await sendWithRetry({
        provider: 'fcm',
        retryDelayMs: input.retryDelayMs,
        send: async () => input.senders.sendFcm(
          fcmCreds,
          { token: input.token.token },
          await input.payload(),
        ),
      })),
    }
  }

  return null
}

const readCurrentToken = async (prisma: Pick<PushDeliveryPrisma, 'deviceToken'>, original: DeviceToken) => {
  const current = await prisma.deviceToken.findUnique({ where: { id: original.id } })
  if (!current || current.inactiveAt || current.token !== original.token || current.userId !== original.userId
    || current.organizationId !== original.organizationId || current.platform !== original.platform
    || current.apnsEnvironment !== original.apnsEnvironment
    || JSON.stringify(current.uoaIdentity) !== JSON.stringify(original.uoaIdentity)) {
    throw new PushRecipientDeniedError()
  }
  return current
}

export type NativeDeliveryInput = {
  prepareRecipient: (endpoint: PushEndpointReference, payload: PushPayload) => Promise<PushPayload>
  prisma: Pick<
    PushDeliveryPrisma,
    '$executeRaw' | 'deviceToken' | 'pushDelivery' | 'userPushSurfacePresence'
  >
  apnsCreds: ApnsCredentials | null
  fcmCreds: FcmCredentials | null
  senders: PushSenders
  retryDelayMs: (completedAttempt: number) => number
  payload: PushPayload
  payloadByRecipient?: ReadonlyMap<string, PushPayload>
  recipientIds: string[]
  organizationId: string
  /** The app this push belongs to; only its app's devices receive it. `null`: every device (one app). */
  appInterface?: TeamInterface | null
  messageId: string | null
  notificationKey: string
  surface: PushSurfaceTarget
  now: () => Date
  bypassSurfaceSuppression: boolean
}

/**
 * Deliver the notification to every recipient's registered native (APNs/FCM)
 * device tokens, pruning the ones the provider reports dead.
 *
 * A provider failure never escapes the per-token loop — one dead endpoint must
 * not abort the rest of the fan-out. The claim statements around it deliberately
 * do escape: they sit outside the try, so a database error taking, releasing or
 * completing a claim aborts the batch and fails the job. Without a working
 * `push_send_claims` table there is no duplicate guard, and continuing anyway
 * would send unguarded.
 */
export const deliverNativeTokens = async (
  input: NativeDeliveryInput,
): Promise<{ summary: PushDispatchSummary; tokenCount: number }> => {
  const summary: PushDispatchSummary = { sent: 0, failed: 0, pruned: 0 }
  const tokens = await input.prisma.deviceToken.findMany({
    where: {
      organizationId: input.organizationId,
      userId: { in: input.recipientIds },
      inactiveAt: null,
      ...(input.appInterface ? { appInterface: input.appInterface } : {}),
    },
  })
  if (tokens.length === 0) {
    return { summary, tokenCount: 0 }
  }

  const deadTokens: DeviceToken[] = []
  const checkedRecipients = new Set<string>()
  const recipientsViewingTarget = new Set<string>()
  for (const token of tokens) {
    if (!input.bypassSurfaceSuppression && !checkedRecipients.has(token.userId)) {
      checkedRecipients.add(token.userId)
      const viewers = await findRecipientsViewingPushSurface(input.prisma, {
        now: input.now(),
        organizationId: input.organizationId,
        recipientIds: [token.userId],
        surface: input.surface,
      })
      for (const viewer of viewers) recipientsViewingTarget.add(viewer)
    }
    if (!input.bypassSurfaceSuppression && recipientsViewingTarget.has(token.userId)) {
      continue
    }
    // Resolved before the claim: a platform with no configured credentials is
    // not a send, so it must not consume this notification's claim either.
    const transport = configuredTransportOf(token, input.apnsCreds, input.fcmCreds)
    if (!transport) {
      // No configured provider for this platform — skip silently.
      continue
    }
    // The duplicate gate. Everything above re-decides whether this device
    // should be rung at all; from here down a provider is contacted, so the
    // claim is taken first and a loser skips the send rather than failing the
    // job. `sendConfiguredToken`'s transient-failure retries all happen inside
    // this one claim, so no queue redelivery can interleave with them. Inside
    // the claim a retry can still repeat an accepted send: FCM maps a thrown
    // HTTP call to `status: 0`, which `isTransientPushFailure` retries, so a
    // send the server took but whose response was lost is attempted again.
    // APNs retries only 5xx and has no such case.
    const claimRef: PushSendClaimRef = {
      endpointKey: pushEndpointKey(transport, token.token),
      notificationKey: input.notificationKey,
      organizationId: input.organizationId,
    }
    const claimed = await claimPushSend(input.prisma, {
      ...claimRef,
      provider: transport,
    })
    if (!claimed) {
      continue
    }
    let outcome: PushSendOutcome | null = null
    try {
      outcome = await sendConfiguredToken({
        apnsCreds: input.apnsCreds,
        fcmCreds: input.fcmCreds,
        payload: async () => {
          const current = await readCurrentToken(input.prisma, token)
          const prepared = await input.prepareRecipient(current,
            input.payloadByRecipient?.get(token.userId) ?? input.payload)
          await readCurrentToken(input.prisma, token)
          return prepared
        },
        retryDelayMs: input.retryDelayMs,
        senders: input.senders,
        token,
      })
    } catch (err) {
      if (err instanceof PushRecipientDeniedError || err instanceof HumanAuthorityDeferredError) {
        await releasePushSendClaim(input.prisma, claimRef)
        if (err instanceof HumanAuthorityDeferredError) throw err
        continue
      }
      summary.failed += 1
      console.error('[push-delivery] send failed', {
        tokenId: token.id,
        platform: token.platform,
        err,
      })
      // Nothing reached the provider, so the claim must not outlive the
      // attempt: give it back and let the next delivery of this job try again.
      await releasePushSendClaim(input.prisma, claimRef)
      continue
    }

    if (!outcome) {
      // Unreachable: `configuredTransportOf` above already refused this token.
      await releasePushSendClaim(input.prisma, claimRef)
      continue
    }

    if (outcome.result.ok) {
      summary.sent += 1
      // The one transition that makes a claim permanent. Only now is a second
      // send of this notification to this device a duplicate.
      await markPushSendSent(input.prisma, claimRef)
    } else {
      summary.failed += 1
      // A definitive failure, retries already exhausted. Releasing is what
      // stops a ring that never happened being suppressed forever; a dead
      // endpoint is pruned below, so releasing cannot make it be retried.
      await releasePushSendClaim(input.prisma, claimRef)
    }
    if (outcome.result.deadToken) {
      deadTokens.push(token)
    }

    try {
      await input.prisma.pushDelivery.create({
        data: {
          organizationId: input.organizationId,
          userId: token.userId,
          messageId: input.messageId,
          provider: outcome.provider,
          status: deliveryStatusOf(outcome.result),
          errorCode: errorCodeOf(outcome.result),
          attempts: outcome.attempts,
        },
      })
    } catch (err) {
      console.error('[push-delivery] delivery log failed', {
        tokenId: token.id,
        platform: token.platform,
        err,
      })
    }
  }

  if (deadTokens.length > 0) {
    const deleted = await input.prisma.deviceToken.deleteMany({ where: { id: { in: deadTokens.map(token => token.id) },
      OR: deadTokens.map(token => ({ id: token.id, token: token.token,
        registrationVersion: token.registrationVersion })),
    } })
    summary.pruned = deleted.count
  }

  return { summary, tokenCount: tokens.length }
}

