import { TeamScopeError } from '@nessie/db'
import type { ApnsCredentials, FcmCredentials, PushPayload, PushResult } from '@nessie/push'
import { runWorkerExternalOperation } from '../authority/claim-context.js'
import type { PushDeliveryPrisma, PushDispatchSummary, PushSenders } from './push-delivery-core.js'
import { preparePushRecipient, type PushRecipientAdmission,
  type PushRecipientSettings } from './push-recipient-admission.js'
import { renderPushPayload, type PushPayloadSource } from './push-payload.js'
import { PUSH_MAX_SEND_ATTEMPTS, shouldRetryPushFailure, type PushRetryProvider } from './push-retry.js'
import { findRecipientsViewingPushSurface, type PushSurfaceTarget } from './push-surface-presence.js'
import { claimPushSend, markPushSendSent, pushEndpointKey, releasePushSendClaim,
  type PushSendClaimRef } from './push-send-claim.js'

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
    send: (settings: PushRecipientSettings) => Promise<PushResult>
    prepareRecipient: () => Promise<PushRecipientSettings | null>
    retryDelayMs: (completedAttempt: number) => number
  },
): Promise<{ attempts: number; result: PushResult } | null> => {
  let attempts = 0

  while (attempts < PUSH_MAX_SEND_ATTEMPTS) {
    const settings = await input.prepareRecipient()
    if (!settings) return null
    attempts += 1
    const result = await runWorkerExternalOperation(() => input.send(settings)).catch((error: unknown) => {
      if (error instanceof TeamScopeError) throw error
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
    payloadSource: PushPayloadSource
    prepareRecipient: () => Promise<PushRecipientSettings | null>
    retryDelayMs: (completedAttempt: number) => number
    senders: PushSenders
    token: PushDeviceTokenForSend
  },
): Promise<PushSendOutcome | null> => {
  if (input.token.platform === 'ios' && input.apnsCreds) {
    const apnsCreds = input.token.apnsEnvironment
      ? { ...input.apnsCreds, environment: input.token.apnsEnvironment }
      : input.apnsCreds
    const outcome = await sendWithRetry({
        provider: 'apns',
        prepareRecipient: input.prepareRecipient,
        retryDelayMs: input.retryDelayMs,
        send: (settings) => input.senders.sendApns(
          apnsCreds,
          { token: input.token.token },
          renderPushPayload(input.payloadSource, settings),
        ),
      })
    return outcome ? { provider: 'apns', ...outcome } : null
  }

  if (input.token.platform === 'android' && input.fcmCreds) {
    const fcmCreds = input.fcmCreds
    const outcome = await sendWithRetry({
        provider: 'fcm',
        prepareRecipient: input.prepareRecipient,
        retryDelayMs: input.retryDelayMs,
        send: (settings) => input.senders.sendFcm(
          fcmCreds,
          { token: input.token.token },
          renderPushPayload(input.payloadSource, settings),
        ),
      })
    return outcome ? { provider: 'fcm', ...outcome } : null
  }

  return null
}

type NativeDeliveryInput = {
  prisma: Pick<
    PushDeliveryPrisma,
    '$executeRaw' | '$queryRaw' | 'deviceToken' | 'pushDelivery' | 'userPushSurfacePresence'
  >
  admission: PushRecipientAdmission
  apnsCreds: ApnsCredentials | null
  fcmCreds: FcmCredentials | null
  senders: PushSenders
  retryDelayMs: (completedAttempt: number) => number
  payload: PushPayload
  payloadForLocale?: PushPayloadSource['payloadForLocale']
  payloadForPreferences?: PushPayloadSource['payloadForPreferences']
  recipientIds: string[]
  organizationId: string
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
    },
  })
  if (tokens.length === 0) {
    return { summary, tokenCount: 0 }
  }

  const deadTokenIds: string[] = []
  const checkedRecipients = new Set<string>()
  const recipientsViewingTarget = new Set<string>()
  for (const token of tokens) {
    const prepareRecipient = (): Promise<PushRecipientSettings | null> => preparePushRecipient(
      input.prisma, token.userId, input.admission, input.now(),
    )
    if (!await prepareRecipient()) continue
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
        prepareRecipient,
        apnsCreds: input.apnsCreds,
        fcmCreds: input.fcmCreds,
        payloadSource: {
          payload: input.payload,
          ...(input.payloadForLocale ? { payloadForLocale: input.payloadForLocale } : {}),
          ...(input.payloadForPreferences ? { payloadForPreferences: input.payloadForPreferences } : {}),
        },
        retryDelayMs: input.retryDelayMs,
        senders: input.senders,
        token,
      })
    } catch (err) {
      if (err instanceof TeamScopeError) throw err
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
      // Recipient access can be revoked between endpoints or retry attempts.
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
      deadTokenIds.push(token.id)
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
      if (err instanceof TeamScopeError) throw err
      console.error('[push-delivery] delivery log failed', {
        tokenId: token.id,
        platform: token.platform,
        err,
      })
    }
  }

  if (deadTokenIds.length > 0) {
    await input.prisma.deviceToken.deleteMany({ where: { id: { in: deadTokenIds } } })
    summary.pruned = deadTokenIds.length
  }

  return { summary, tokenCount: tokens.length }
}
