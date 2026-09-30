import type { PrismaClient } from '@prisma/client'
import { safeFetch } from '@nessie/runtime'
import type { UiLanguage, UserPreferences } from '@nessie/schemas'
import {
  sendApns,
  sendFcm,
  type ApnsCredentials,
  type FcmCredentials,
  type FetchLike,
  type PushPayload,
  type PushResult,
  type PushTarget,
  type WebPushCredentials,
} from '@nessie/push'
import { deliverWebPush } from './web-push-delivery.js'
import { deliverNativeTokens } from './push-native-delivery.js'
import type { PushRecipientAdmission } from './push-recipient-admission.js'
import { findRecipientsViewingPushSurface } from './push-surface-presence.js'
import type { PushSurfaceTarget } from './push-surface-presence.js'


/**
 * Provider-agnostic push delivery core, shared by every notification source:
 * the channel-message fan-out ({@link handlePushDispatch}) and the budget-alert
 * fan-out ({@link handleBudgetAlertDispatch}). It delivers one already-built
 * {@link PushPayload} to an explicit set of recipient user ids over native
 * tokens + browser Web Push, logging each attempt to `push_deliveries` and
 * pruning dead endpoints. It holds NO opinion about who the recipients are or
 * where the deep link points — that is each caller's job — so there is a single
 * delivery implementation. Credential loading lives in `./push-credentials.ts`
 * and is re-exported here so every existing import path keeps working.
 *
 * **Once an endpoint's claim reads `sent`, no later delivery sends it again.**
 * Every caller supplies a `notificationKey` — the notification's own durable
 * identity, which corresponds to its enqueue idempotency key without being the
 * same string (the API enqueues `push:<messageId>`; the handler passes
 * `push:message:<messageId>` here) — and this core claims a `push_send_claims`
 * row for `(notificationKey, endpoint)` *before* it calls a provider. A
 * redelivered job loses that claim and skips the send instead of notifying the
 * device twice. The claim is only promoted once a provider has accepted; a send
 * that definitively failed releases it, so a later redelivery genuinely retries
 * rather than silently dropping a ring. The exact scope of the guarantee, and
 * the three cases in which an accepted send is repeated anyway, are stated once
 * in `./push-send-claim.ts` — this module adds nothing to it.
 * `push_deliveries` keeps its unchanged post-send meaning: the outcome log ops
 * reads, with the provider, the status and the error code.
 */

export { loadPushCredentials } from './push-credentials.js'
export type { LoadedPushCredentials } from './push-credentials.js'

/** Minimal Prisma surface the delivery core touches — keeps tests light. */
export type PushDeliveryPrisma = Pick<
  PrismaClient,
  | '$executeRaw'
  | '$queryRaw'
  | 'pushCredential'
  | 'deviceToken'
  | 'mcpOAuthSecret'
  | 'pushDelivery'
  | 'userPushSurfacePresence'
  | 'webPushSubscription'
>

export type PushSenders = {
  sendApns: (
    creds: ApnsCredentials,
    target: PushTarget,
    payload: PushPayload,
  ) => Promise<PushResult>
  sendFcm: (
    creds: FcmCredentials,
    target: PushTarget,
    payload: PushPayload,
  ) => Promise<PushResult>
}

// FCM's OAuth token exchange targets the service account's own `token_uri`,
// which is operator-supplied JSON and therefore attacker-controllable. Validate
// it, pin the socket to the vetted address, and refuse redirects outright — an
// unsafe URL throws and that one send fails, which is the correct outcome.
const safeFcmFetch: FetchLike = (url, init) =>
  safeFetch(
    url,
    { method: init.method, headers: init.headers, body: init.body },
    { maxRedirects: 0 },
  ).then((response) => ({ status: response.status, text: () => response.text() }))

export const defaultPushSenders: PushSenders = {
  sendApns,
  sendFcm: (creds, target, payload) => sendFcm(creds, target, payload, safeFcmFetch),
}

export type PushDispatchSummary = {
  sent: number
  failed: number
  pruned: number
}

export type DeliverToRecipientsInput = {
  prisma: PushDeliveryPrisma
  admission: PushRecipientAdmission
  apnsCreds: ApnsCredentials | null
  fcmCreds: FcmCredentials | null
  webPush?: WebPushCredentials
  senders?: PushSenders
  retryDelayMs: (completedAttempt: number) => number
  payload: PushPayload
  /** Localized copy uses only the freshly authorized recipient settings projection. */
  payloadForLocale?: (locale: UiLanguage) => PushPayload
  /** Message previews are rebuilt from current product preferences before each attempt. */
  payloadForPreferences?: (preferences: UserPreferences, locale: UiLanguage) => PushPayload
  /** Optional browser-specific localized payload (for action-bearing calls). */
  webPayloadForLocale?: (locale: UiLanguage) => PushPayload
  webPayloadForPreferences?: (preferences: UserPreferences, locale: UiLanguage) => PushPayload
  /** Optional browser-only framing; calls must not put their meeting URI in native payloads. */
  webPayload?: PushPayload
  /** The pre-filtered recipient user ids (preferences already applied). */
  recipientIds: string[]
  organizationId: string
  /** Deep link the notification opens (e.g. `/channels/:id`, `/admin/usage`). */
  deepLinkUrl: string
  /** Structured equivalent of the deep link for exact page-aware suppression. */
  surface: PushSurfaceTarget
  /** Current clock, sampled immediately before every delivery path. */
  now: () => Date
  /** Optional source message; null for non-message notifications. */
  messageId?: string | null
  /**
   * The notification's durable identity, and the reason a redelivered job does
   * not notify twice. Required, never optional: a caller that could omit it
   * would be a second unclaimed send path, which is the defect this exists to
   * close (horizontal-scaling invariant 3). Derive it from the fact that makes
   * the notification unique and match its enqueue idempotency key —
   * `push:message:<id>`, `push:attention:<alertId>` — never from a clock
   * reading or a random value.
   */
  notificationKey: string
  /** Rings every device, including devices already viewing the destination. */
  bypassSurfaceSuppression?: boolean
}

/**
 * Fan one built payload out to a fixed recipient set over native + Web Push.
 * Returns the combined summary; never throws for an individual endpoint.
 */
export const deliverToRecipients = async (
  input: DeliverToRecipientsInput,
): Promise<PushDispatchSummary> => {
  const summary: PushDispatchSummary = { sent: 0, failed: 0, pruned: 0 }
  if (input.recipientIds.length === 0) {
    return summary
  }
  const recipientsViewingTarget = input.bypassSurfaceSuppression
    ? new Set<string>()
    : await findRecipientsViewingPushSurface(input.prisma, {
      now: input.now(),
      organizationId: input.organizationId,
      recipientIds: input.recipientIds,
      surface: input.surface,
    })
  const recipientIds = input.recipientIds.filter((id) => !recipientsViewingTarget.has(id))
  if (recipientIds.length === 0) {
    return summary
  }
  const senders: PushSenders = input.senders ?? defaultPushSenders
  const messageId = input.messageId ?? null

  if (input.apnsCreds || input.fcmCreds) {
    const native = await deliverNativeTokens({
      prisma: input.prisma,
      admission: input.admission,
      apnsCreds: input.apnsCreds,
      fcmCreds: input.fcmCreds,
      senders,
      retryDelayMs: input.retryDelayMs,
      payload: input.payload,
      ...(input.payloadForLocale ? { payloadForLocale: input.payloadForLocale } : {}),
      ...(input.payloadForPreferences ? { payloadForPreferences: input.payloadForPreferences } : {}),
      recipientIds,
      organizationId: input.organizationId,
      messageId,
      notificationKey: input.notificationKey,
      surface: input.surface,
      now: input.now,
      bypassSurfaceSuppression: input.bypassSurfaceSuppression ?? false,
    })
    summary.sent += native.summary.sent
    summary.failed += native.summary.failed
    summary.pruned += native.summary.pruned
  }

  if (input.webPush) {
    const recipientsViewingTarget = input.bypassSurfaceSuppression
      ? new Set<string>()
      : await findRecipientsViewingPushSurface(input.prisma, {
        now: input.now(),
        organizationId: input.organizationId,
        recipientIds,
        surface: input.surface,
      })
    const webRecipientIds = recipientIds.filter((id) => !recipientsViewingTarget.has(id))
    if (webRecipientIds.length === 0) {
      return summary
    }
    const web = await deliverWebPush({
      prisma: input.prisma,
      admission: input.admission,
      creds: input.webPush,
      recipientIds: webRecipientIds,
      payload: input.webPayload ?? input.payload,
      ...((input.webPayloadForLocale ?? input.payloadForLocale)
        ? { payloadForLocale: input.webPayloadForLocale ?? input.payloadForLocale } : {}),
      ...((input.webPayloadForPreferences ?? input.payloadForPreferences)
        ? { payloadForPreferences: input.webPayloadForPreferences ?? input.payloadForPreferences } : {}),
      organizationId: input.organizationId,
      messageId,
      notificationKey: input.notificationKey,
      deepLinkUrl: input.deepLinkUrl,
      now: input.now,
    })
    summary.sent += web.sent
    summary.failed += web.failed
    summary.pruned += web.pruned
  }

  return summary
}
