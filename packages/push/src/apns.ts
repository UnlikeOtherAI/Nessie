/**
 * APNs sender (token-based auth, HTTP/2).
 *
 * Mints + caches an ES256 JWT (≤ 20 min), reuses a single HTTP/2 session per
 * host, builds the APNs JSON payload, and classifies the response into a
 * {@link PushResult} (including dead-token detection).
 */
import type { KeyObject } from 'node:crypto'
import { loadApnsKey, mintApnsJwt } from './jwt.js'
import { createHttp2Transport } from './http2-transport.js'
import { pushFailure, PushProviderConfigurationError } from './provider-faults.js'
import type { ApnsTransport, ApnsTransportFactory } from './transport.js'
import type {
  ApnsCredentials,
  LiveActivityPush,
  PushPayload,
  PushResult,
  PushTarget,
} from './types.js'

const APNS_HOSTS = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
} as const

/** Re-mint the auth JWT after this many milliseconds (Apple allows ≤ 60 min). */
const JWT_TTL_MS = 20 * 60 * 1000

/** APNs reasons that mean the token is permanently invalid. */
const DEAD_TOKEN_REASONS = new Set(['BadDeviceToken', 'Unregistered', 'ExpiredToken'])
const CREDENTIAL_REASONS = new Set([
  'BadCertificate', 'BadCertificateEnvironment', 'ExpiredProviderToken', 'Forbidden',
  'InvalidProviderToken', 'MissingProviderToken', 'BadTopic', 'MissingTopic', 'TopicDisallowed',
  'DeviceTokenNotForTopic', 'BadEnvironmentKeyId', 'UnrelatedKeyId',
])
const PAYLOAD_REASONS = new Set([
  'BadCollapseId', 'BadExpirationDate', 'BadMessageId', 'BadPath', 'BadPriority',
  'DuplicateHeaders', 'InvalidPushType', 'MethodNotAllowed', 'PayloadEmpty', 'PayloadTooLarge',
])

interface CachedJwt {
  token: string
  mintedAt: number
}

/** Build the standard APNs JSON body for a payload. */
export const buildApnsBody = (payload: PushPayload): string => {
  const aps: Record<string, unknown> = {
    alert: {
      title: payload.title,
      ...(payload.subtitle ? { subtitle: payload.subtitle } : {}),
      body: payload.body,
    },
  }
  if (payload.badge !== undefined) aps.badge = payload.badge
  if (payload.collapseId !== undefined) aps['thread-id'] = payload.collapseId
  if (payload.category !== undefined) aps.category = payload.category
  // expo-notifications serializes an APNs remote notification's `userInfo.body`
  // as `content.data`. Keep all routing metadata under that one key so a direct
  // APNs payload reaches the native deep-link bridge instead of just showing an
  // alert with no actionable destination.
  return JSON.stringify({ aps, ...(payload.data ? { body: payload.data } : {}) })
}

const epochSeconds = (at: Date): number => Math.floor(at.getTime() / 1000)

/** Build the APNs JSON body that starts, updates or ends a Live Activity. */
export const buildLiveActivityBody = (push: LiveActivityPush): string => {
  const aps: Record<string, unknown> = {
    timestamp: epochSeconds(push.at),
    event: push.event,
    'content-state': push.contentState,
  }
  if (push.event === 'start') {
    aps['attributes-type'] = push.attributesType
    aps.attributes = push.attributes
    // From iOS 18 the token an activity is updated through is only issued on request.
    aps['input-push-token'] = 1
    aps.alert = push.alert
  }
  if (push.event === 'end' && push.dismissAt) aps['dismissal-date'] = epochSeconds(push.dismissAt)
  return JSON.stringify({ aps })
}

const parseReason = (body: string): string | undefined => {
  if (!body) return undefined
  try {
    const parsed = JSON.parse(body) as { reason?: unknown }
    return typeof parsed.reason === 'string' ? parsed.reason : undefined
  } catch {
    return undefined
  }
}

/**
 * Stateful APNs client: caches the auth JWT and the HTTP/2 session across
 * sends. Bind it to one set of credentials.
 */
export class ApnsClient {
  private readonly key: KeyObject
  private cachedJwt: CachedJwt | null = null
  private transport: ApnsTransport | null = null

  constructor(
    private readonly creds: ApnsCredentials,
    private readonly transportFactory: ApnsTransportFactory = createHttp2Transport,
    private readonly now: () => number = Date.now,
  ) {
    try {
      this.key = loadApnsKey(creds.p8)
    } catch {
      throw new PushProviderConfigurationError('apns', 'APNs signing key could not be loaded')
    }
  }

  private authToken(): string {
    const current = this.now()
    if (this.cachedJwt && current - this.cachedJwt.mintedAt < JWT_TTL_MS) {
      return this.cachedJwt.token
    }
    const token = mintApnsJwt(
      this.key,
      this.creds.keyId,
      this.creds.teamId,
      Math.floor(current / 1000),
    )
    this.cachedJwt = { token, mintedAt: current }
    return token
  }

  private getTransport(): ApnsTransport {
    if (!this.transport) {
      this.transport = this.transportFactory(APNS_HOSTS[this.creds.environment])
    }
    return this.transport
  }

  async send(target: PushTarget, payload: PushPayload): Promise<PushResult> {
    const headers: Record<string, string> = {
      'apns-topic': this.creds.topic,
      'apns-push-type': 'alert',
    }
    if (payload.collapseId !== undefined) {
      headers['apns-collapse-id'] = payload.collapseId
    }
    if (payload.priority === 'high') {
      headers['apns-priority'] = '10'
    }

    return this.deliver(target, headers, () => buildApnsBody(payload))
  }

  /**
   * Start, update or end a Live Activity. A start goes to the device's
   * push-to-start token; an update and an end go to the activity's own token.
   */
  sendLiveActivity(target: PushTarget, push: LiveActivityPush): Promise<PushResult> {
    return this.deliver(target, {
      'apns-topic': `${this.creds.topic}.push-type.liveactivity`,
      'apns-push-type': 'liveactivity',
      // iOS counts 10 against an app's budget and delivers 5 when it suits the phone.
      'apns-priority': push.urgent ? '10' : '5',
      'apns-expiration': String(epochSeconds(push.expiresAt)),
    }, () => buildLiveActivityBody(push))
  }

  private async deliver(
    target: PushTarget, messageHeaders: Record<string, string>, encode: () => string,
  ): Promise<PushResult> {
    let headers: Record<string, string>
    try {
      headers = { authorization: `bearer ${this.authToken()}`, ...messageHeaders }
    } catch {
      return pushFailure('apns', 'credentials', 0, 'APNs signing failed')
    }
    let requestBody: string
    try {
      requestBody = encode()
    } catch {
      return pushFailure('apns', 'payload', 0, 'APNs payload could not be encoded')
    }
    let status: number
    let apnsId: string | undefined
    let body: string
    try {
      const response = await this.getTransport().send({
        method: 'POST',
        path: `/3/device/${target.token}`,
        headers,
        body: requestBody,
      })
      status = response.status
      apnsId = response.apnsId
      body = response.body
    } catch {
      return pushFailure('apns', 'transport', 0, 'APNs transport failed')
    }

    if (status === 200) {
      return { ok: true, status, deadToken: false, messageId: apnsId }
    }
    const reason = parseReason(body) ?? ''
    const summary = `APNs request failed with status ${status}`
    if (status >= 500) return pushFailure('apns', 'provider', status, summary)
    if (!status) return pushFailure('apns', 'transport', 0, 'APNs returned no response')
    if (status === 410 || DEAD_TOKEN_REASONS.has(reason)) {
      return pushFailure('apns', 'dead_token', status, DEAD_TOKEN_REASONS.has(reason) ? reason : summary)
    }
    if (status === 401 || status === 403 || CREDENTIAL_REASONS.has(reason)) {
      return pushFailure('apns', 'credentials', status, CREDENTIAL_REASONS.has(reason) ? reason : summary)
    }
    if (status === 413 || PAYLOAD_REASONS.has(reason)) {
      return pushFailure('apns', 'payload', status, PAYLOAD_REASONS.has(reason) ? reason : summary)
    }
    return pushFailure('apns', 'rejected', status, summary)
  }

  /** Tear down the underlying HTTP/2 session. */
  async close(): Promise<void> {
    if (this.transport) {
      const transport = this.transport
      this.transport = null
      await transport.close()
    }
  }
}

/** One-shot APNs send. Builds a client, sends, and tears the session down. */
export const sendApns = async (
  creds: ApnsCredentials,
  target: PushTarget,
  payload: PushPayload,
): Promise<PushResult> => {
  const client = new ApnsClient(creds)
  try {
    return await client.send(target, payload)
  } finally {
    await client.close()
  }
}

/** One-shot Live Activity send, like {@link sendApns}. */
export const sendLiveActivity = async (
  creds: ApnsCredentials,
  target: PushTarget,
  push: LiveActivityPush,
): Promise<PushResult> => {
  const client = new ApnsClient(creds)
  try {
    return await client.sendLiveActivity(target, push)
  } finally {
    await client.close()
  }
}
