/**
 * Public input/output types for the push senders.
 *
 * Credentials are passed in as already-decrypted plain objects. This package
 * never reads stored secrets, never touches a database, and never knows about
 * tenants — a caller (a worker step) loads + decrypts credentials and hands
 * them to {@link sendApns} / {@link sendFcm}.
 */

/** Apple APNs token-auth (.p8) credentials, already decrypted. */
export interface ApnsCredentials {
  /** PEM-encoded PKCS#8 EC P-256 private key (the contents of the .p8 file). */
  p8: string
  /** Apple Key ID for the .p8 key (the `kid` JWT header). */
  keyId: string
  /** Apple Team ID (the JWT `iss` claim). */
  teamId: string
  /** APNs topic — the app bundle id. */
  topic: string
  /** Which APNs host to target. */
  environment: 'sandbox' | 'production'
}

/** Google FCM credentials, already decrypted. */
export interface FcmCredentials {
  /**
   * Raw Firebase service-account JSON string. Parsed internally to read
   * `project_id`, `client_email`, `private_key`, and `token_uri`.
   */
  serviceAccountJson: string
}

/** The notification content to deliver, platform-agnostic. */
export interface PushPayload {
  /** Person or agent that produced the notification. */
  title: string
  /**
   * Context for platforms that support a second alert line (APNs). Other
   * platforms compose it into the title so the destination is never lost.
   */
  subtitle?: string
  body: string
  /** Optional badge count (source of truth is the caller). */
  badge?: number
  /** Arbitrary string→string data carried alongside the alert (deep links). */
  data?: Record<string, string>
  /** Coalescing id (APNs collapse-id / FCM collapse_key). */
  collapseId?: string
  /** Delivery urgency, used for calls that need immediate device attention. */
  priority?: 'normal' | 'high'
  /** Native notification category/channel identifier. */
  category?: string
}

/** What starts, updates or ends one ActivityKit Live Activity. */
export type LiveActivityPush = {
  /** When this content was true; iOS ignores an update older than the one it shows. */
  at: Date
  /** The activity's `ContentState`, exactly as its Swift type decodes it. */
  contentState: Record<string, unknown>
  /** How long APNs keeps trying while the phone cannot be reached. */
  expiresAt: Date
  /** Whether the phone should show it at once. */
  urgent: boolean
} & (
  | {
    event: 'start'
    /** The Swift name of the `ActivityAttributes` type. */
    attributesType: string
    attributes: Record<string, unknown>
    /** iOS starts an activity only with an alert; without a sound it stays silent. */
    alert: { title: string; body: string }
  }
  | { event: 'update' }
  /** `dismissAt` is when it leaves the Lock Screen; iOS keeps it four hours at most. */
  | { event: 'end'; dismissAt?: Date }
)

/** A message the Android app itself handles: it shows nothing on its own. */
export interface FcmDataMessage {
  data: Record<string, string>
  /** While the phone is unreachable only the newest message of a key waits. */
  collapseKey: string
  ttlSeconds: number
}

/** A single device to deliver to. */
export interface PushTarget {
  /** The native APNs/FCM device token (not an Expo token). */
  token: string
}

/** VAPID application-server credentials for Web Push, already decoded. */
export interface WebPushCredentials {
  /** base64url uncompressed P-256 public point (65 bytes). */
  publicKey: string
  /** base64url raw P-256 private scalar (32 bytes). */
  privateKey: string
  /** Contact `sub` claim — a `mailto:` or `https:` URI. */
  subject: string
}

/** A single browser Web Push subscription to deliver to (the PushSubscription). */
export interface WebPushTarget {
  /** The push-service endpoint URL the browser handed us. */
  endpoint: string
  /** base64url subscription public key (`keys.p256dh`). */
  p256dh: string
  /** base64url subscription auth secret (`keys.auth`). */
  auth: string
}

export type PushFailure = 'dead_token' | 'credentials' | 'payload' | 'provider' | 'transport' | 'throttled' | 'rejected'

/** The outcome of a single delivery attempt. */
export interface PushResult {
  /** True when the provider accepted the notification. */
  ok: boolean
  /** HTTP status from the provider (0 if the request never completed). */
  status: number
  /** Provider message id when available (APNs apns-id / FCM message name). */
  messageId?: string
  /** A bounded provider reason or a local summary when not ok. */
  error?: string
  /** Classification when available. */
  failure?: PushFailure
  /**
   * True when the token is permanently invalid and should be pruned from the
   * registry (APNs Unregistered/BadDeviceToken, FCM UNREGISTERED or explicit token validation).
   */
  deadToken: boolean
}
