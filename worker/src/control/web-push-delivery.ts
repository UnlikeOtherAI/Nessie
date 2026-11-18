import { callActionSubscriptionDigest } from '@nessie/team-admin'
import type { TeamInterface } from '@nessie/schemas'
import type { WebPushSubscription } from '@prisma/client'
import { PushRecipientDeniedError, type PushEndpointReference } from './push-recipient-authority.js'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import type { PrismaClient } from '@prisma/client'
import {
  WebPushClient,
  type PushPayload,
  type PushResult,
  type WebPushCredentials,
  type WebPushFetch,
  type WebPushTarget,
} from '@nessie/push'
import { safeFetch, UrlSafetyError, type SafeFetchOptions } from '@nessie/runtime'

import {
  claimPushSend,
  markPushSendSent,
  pushEndpointKey,
  releasePushSendClaim,
  type PushSendClaimRef,
} from './push-send-claim.js'

/**
 * Browser Web Push fan-out for a dispatched notification. Runs alongside (not
 * instead of) the native APNs/FCM delivery in {@link handlePushDispatch}: it
 * loads the recipients' stored {@link WebPushSubscription} rows, sends each the
 * same notification (with a deep-link `data.url` the service worker opens),
 * prunes subscriptions the push service reports gone, and logs each attempt to
 * the `push_deliveries` ledger as `provider: 'webpush'`. Each POST is gated by a
 * `push_send_claims` row for `(notificationKey, endpoint)`: a redelivered
 * dispatch job skips any endpoint whose claim already reads `sent`, and the
 * claim is only promoted once the push service has accepted it, so a POST that
 * failed is retried by the next delivery instead of being suppressed forever.
 * The guarantee itself, and the cases it does not cover, belong to
 * `./push-send-claim.ts`; nothing here strengthens it.
 *
 * The prisma surface and sender are injected so the path is unit-testable with
 * no live database or network.
 */

/** Minimal Prisma surface this helper touches — keeps tests light. */
export type WebPushDeliveryPrisma = Pick<
  PrismaClient,
  '$executeRaw' | 'webPushSubscription' | 'pushDelivery'
>

/** Web Push sender, injected so tests can stub it (default: real network). */
export type WebPushSender = (
  creds: WebPushCredentials,
  target: WebPushTarget,
  payload: PushPayload,
) => Promise<PushResult>

export type WebPushDeliverySummary = {
  sent: number
  failed: number
  pruned: number
}

export type DeliverWebPushInput = {
  prepareRecipient: (endpoint: PushEndpointReference, payload: PushPayload) => Promise<PushPayload>
  prisma: WebPushDeliveryPrisma
  creds: WebPushCredentials
  recipientIds: string[]
  /** The base notification already built for native delivery (title/body/data). */
  payload: PushPayload
  /** Optional per-recipient copy prepared by the shared delivery core. */
  payloadByRecipient?: ReadonlyMap<string, PushPayload>
  organizationId: string
  /** The app this push belongs to; only its app's browsers receive it. `null`: every browser (one app). */
  appInterface?: TeamInterface | null
  /** Optional source message; null for non-message notifications (budget alerts). */
  messageId: string | null
  /**
   * The notification's durable identity, claimed per subscription before the
   * POST so a redelivered dispatch job cannot notify the same browser twice.
   * Threaded down from {@link deliverToRecipients}; see `./push-send-claim.ts`.
   */
  notificationKey: string
  /** Deep link the service worker focuses/opens (e.g. `/channels/:id`, `/admin/usage`). */
  deepLinkUrl: string
  /** Sender injection for tests (default: the real {@link WebPushClient} on the pinned transport). */
  sender?: WebPushSender
  /**
   * safeFetch options for the default sender's pinned transport, injected so
   * tests can exercise the real dial without DNS (e.g. a stubbed resolveHost).
   */
  fetchOptions?: SafeFetchOptions
}

type DeliveryStatus = 'sent' | 'failed' | 'dead'

const deliveryStatusOf = (result: PushResult): DeliveryStatus => {
  if (result.ok) {
    return 'sent'
  }
  return result.deadToken ? 'dead' : 'failed'
}

const errorCodeOf = (result: PushResult): string | null => {
  if (result.ok) {
    return null
  }
  return result.error ?? `status:${result.status}`
}

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const resultFromError = (error: unknown): PushResult => ({
  ok: false,
  status: 0,
  deadToken: false,
  error: errorMessageOf(error),
})

/**
 * Build the Web Push payload: the same notification plus a `data.url` deep link
 * the service worker focuses/opens. All `data` values stay strings.
 */
const buildWebPayload = (payload: PushPayload, deepLinkUrl: string, recipientUserId: string): PushPayload => ({
  ...payload,
  data: {
    ...(payload.data ?? {}),
    recipientUserId,
    url: deepLinkUrl,
  },
})

// The subscription endpoint is stored operator/user input and was SSRF-checked
// at subscribe time, but DNS can be repointed to an internal host afterwards.
// Re-validate AND pin the socket to the vetted addresses at dial time, and
// refuse redirects outright: a push service answering 3xx must never cause the
// credentialed POST to be replayed at a cross-origin location.
const safeWebPushFetch = (options?: SafeFetchOptions): WebPushFetch => (url, init) =>
  safeFetch(
    url,
    { method: init.method, headers: init.headers, body: init.body },
    { ...options, maxRedirects: 0 },
  ).then((response) => ({ status: response.status, text: () => response.text() }))

const defaultWebPushSender = (options?: SafeFetchOptions): WebPushSender =>
  (creds, target, payload) =>
    new WebPushClient(creds, safeWebPushFetch(options)).send(target, payload)

const readCurrentSubscription = async (prisma: WebPushDeliveryPrisma, original: WebPushSubscription) => {
  const current = await prisma.webPushSubscription.findUnique({ where: { id: original.id } })
  if (!current || current.inactiveAt || current.endpoint !== original.endpoint || current.userId !== original.userId
    || current.organizationId !== original.organizationId || current.p256dh !== original.p256dh
    || current.auth !== original.auth || JSON.stringify(current.uoaIdentity) !== JSON.stringify(original.uoaIdentity)) {
    throw new PushRecipientDeniedError()
  }
  return current
}

export const deliverWebPush = async (
  input: DeliverWebPushInput,
): Promise<WebPushDeliverySummary> => {
  const summary: WebPushDeliverySummary = { sent: 0, failed: 0, pruned: 0 }
  if (input.recipientIds.length === 0) {
    return summary
  }

  const subscriptions = await input.prisma.webPushSubscription.findMany({
    where: { userId: { in: input.recipientIds }, organizationId: input.organizationId, inactiveAt: null,
      ...(input.appInterface ? { appInterface: input.appInterface } : {}) },
  })
  if (subscriptions.length === 0) {
    return summary
  }

  const send = input.sender ?? defaultWebPushSender(input.fetchOptions)
  const deadSubscriptions: WebPushSubscription[] = []

  for (const subscription of subscriptions) {
    // The duplicate gate: claimed before the credentialed POST, so a
    // redelivered job loses the claim and skips this endpoint instead of
    // showing the same notification twice. A loser is not a failure.
    const claimRef: PushSendClaimRef = {
      endpointKey: pushEndpointKey('webpush', subscription.endpoint),
      notificationKey: input.notificationKey,
      organizationId: input.organizationId,
    }
    const claimed = await claimPushSend(input.prisma, {
      ...claimRef,
      provider: 'webpush',
    })
    if (!claimed) {
      continue
    }
    let result: PushResult
    try {
      const current = await readCurrentSubscription(input.prisma, subscription)
      const admittedPayload = await input.prepareRecipient({ ...current, actionSource: { kind: 'webpush', id: current.id,
        digest: callActionSubscriptionDigest(current) } },
        input.payloadByRecipient?.get(subscription.userId) ?? input.payload)
      await readCurrentSubscription(input.prisma, subscription)
      result = await send(
        input.creds,
        {
          endpoint: subscription.endpoint,
          p256dh: subscription.p256dh,
          auth: subscription.auth,
        },
        buildWebPayload(
          admittedPayload,
          input.deepLinkUrl,
          subscription.userId,
        ),
      )
    } catch (err) {
      if (err instanceof PushRecipientDeniedError || err instanceof HumanAuthorityDeferredError) {
        await releasePushSendClaim(input.prisma, claimRef)
        if (err instanceof HumanAuthorityDeferredError) throw err
        continue
      }
      // A guard failure means we simply do NOT POST (SSRF-safe either way). Do
      // not prune on it: the SSRF guard throws the same error for a genuinely
      // blocked host and for a transient DNS hiccup, so pruning would silently
      // destroy a valid subscription on a momentary resolver blip. Count it as a
      // (non-dead) failure; a truly blocked endpoint just keeps failing harmlessly.
      result = err instanceof UrlSafetyError
        ? { ok: false, status: 0, deadToken: false, error: 'endpoint failed safety check' }
        : resultFromError(err)
    }

    if (result.ok) {
      summary.sent += 1
      // The one transition that makes a claim permanent: the push service
      // accepted it, so a second POST would be a duplicate notification.
      await markPushSendSent(input.prisma, claimRef)
    } else {
      summary.failed += 1
      // Nothing was accepted — a refused safety check, a transport error, a
      // rejection. Give the claim back so a redelivery of this job actually
      // retries; a subscription the service reported gone is pruned below, so
      // releasing cannot resurrect a dead endpoint.
      await releasePushSendClaim(input.prisma, claimRef)
    }
    if (result.deadToken) {
      deadSubscriptions.push(subscription)
    }

    try {
      await input.prisma.pushDelivery.create({
        data: {
          organizationId: input.organizationId,
          userId: subscription.userId,
          messageId: input.messageId,
          provider: 'webpush',
          status: deliveryStatusOf(result),
          errorCode: errorCodeOf(result),
          attempts: 1,
        },
      })
    } catch (err) {
      console.error('[web-push-delivery] delivery log failed', {
        subscriptionId: subscription.id,
        err,
      })
    }
  }

  if (deadSubscriptions.length > 0) {
    const deleted = await input.prisma.webPushSubscription.deleteMany({ where: {
      organizationId: input.organizationId, id: { in: deadSubscriptions.map(subscription => subscription.id) },
      OR: deadSubscriptions.map(subscription => ({ id: subscription.id, endpoint: subscription.endpoint,
        p256dh: subscription.p256dh, auth: subscription.auth, lastSeenAt: subscription.lastSeenAt })),
    } })
    summary.pruned = deleted.count
  }

  return summary
}
