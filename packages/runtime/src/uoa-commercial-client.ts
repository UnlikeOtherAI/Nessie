import { createHash, createPrivateKey, randomUUID } from 'node:crypto'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import {
  BILLING_PRODUCT_BACKGROUND_PATH, BILLING_PRODUCT_ENTITLEMENT_PATH,
  BILLING_STORAGE_ENSURE_PATH, BILLING_STORAGE_OBSERVATION_PATH,
  BILLING_COMMERCIAL_EVENTS_PATH, BILLING_COMMERCIAL_ACK_PATH,
  BILLING_PHONE_RELEASE_PATH, phoneReleaseVerdictV1JsonSchema,
  productEntitlementV1JsonSchema, storageEnsureV1JsonSchema, commercialEventsV1JsonSchema,
  type ProductEntitlementV1, type ProductEntitlementManagerV1,
  type StorageEnsureV1, type StorageObservationRequestV1, type CommercialEventsV1,
  type CommercialAcknowledgementV1, type PhoneReleaseVerdictV1,
} from '@unlikeotherai/billing-statement-protocol'
import { safeFetch, type PinnedFetch, type ResolveHost } from './url-safety.js'
import { signUoaProductActor, type UoaProductActorSubject } from './uoa-product-actor.js'

const ajv = new Ajv2020.default({ strict: true, allErrors: true })
addFormats.default(ajv)
const entitlementValidator = ajv.compile<ProductEntitlementV1 | ProductEntitlementManagerV1>(
  productEntitlementV1JsonSchema,
)
const storageValidator = ajv.compile<StorageEnsureV1>(storageEnsureV1JsonSchema)
const eventsValidator = ajv.compile<CommercialEventsV1>(commercialEventsV1JsonSchema)
const phoneValidator = ajv.compile<PhoneReleaseVerdictV1>(phoneReleaseVerdictV1JsonSchema)

export class CommercialAuthorityUnavailable extends Error {
  constructor() { super('Product access could not be checked. Please try again.'); this.name = 'CommercialAuthorityUnavailable' }
}
export class CommercialAuthorityRefused extends Error {
  constructor(readonly status: number) {
    super('Product access is not available for this account.'); this.name = 'CommercialAuthorityRefused'
  }
}

const origin = (value: string, production: boolean): string => {
  const url = new URL(value)
  if ((!['http:', 'https:'].includes(url.protocol)) || (production && url.protocol !== 'https:')
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new CommercialAuthorityUnavailable()
  }
  return url.origin
}

export type CommercialClientDeps = {
  env?: NodeJS.ProcessEnv; fetchImpl?: PinnedFetch; resolveHost?: ResolveHost; now?: () => number
}

/** A product-bound background key never impersonates a human; UOA checks its enrolled company online. */
export const createCommercialClient = (deps: CommercialClientDeps = {}) => {
  const env = deps.env ?? process.env
  const production = env.NODE_ENV === 'production'
  const now = deps.now ?? Date.now
  const recent = new Map<string, ProductEntitlementV1 | ProductEntitlementManagerV1>()
  const pending = new Map<string, Promise<ProductEntitlementV1 | ProductEntitlementManagerV1>>()
  let credentials = ''
  let receiptGeneration = 0
  const request = async (
    path: string, body: Readonly<Record<string, unknown>>, subject?: UoaProductActorSubject,
  ): Promise<unknown> => {
    const baseUrl = origin(env.UOA_BASE_URL?.trim() || 'https://authentication.unlikeotherai.com', production)
    const appKey = env[subject ? 'UOA_ENTITLEMENT_APP_KEY_NESSIE' : 'UOA_COMMERCIAL_WORKER_APP_KEY_NESSIE']?.trim()
    if (!appKey || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(appKey)) throw new CommercialAuthorityUnavailable()
    let actor: string | undefined
    if (subject) {
      try {
        const jwk = JSON.parse(env.UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE ?? '') as {
          kty: string; kid: string; d: string; n: string; e: string; alg?: string; use?: string
        }
        if (jwk.kty !== 'RSA' || !jwk.kid || !jwk.d || !jwk.n || !jwk.e
          || (jwk.alg && jwk.alg !== 'RS256') || (jwk.use && jwk.use !== 'sig')) {
          throw new Error('INVALID_ACTOR_KEY')
        }
        actor = signUoaProductActor({
          actorIssuer: origin(env.NESSIE_API_PUBLIC_URL?.trim() || 'http://localhost:5454', production),
          actorKey: createPrivateKey({ format: 'jwk', key: jwk }), actorKeyId: jwk.kid,
        }, subject, `${baseUrl}${path}`, Math.floor(now() / 1000), randomUUID())
      } catch { throw new CommercialAuthorityUnavailable() }
    }
    let response: Response
    try {
      response = await safeFetch(`${baseUrl}${path}`, {
        method: 'POST', headers: {
          Accept: 'application/json', 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
          'X-UOA-App-Key': appKey, ...(actor ? { 'X-UOA-Actor': actor } : {}),
        }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
      }, { fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost, maxRedirects: 0 })
    } catch { throw new CommercialAuthorityUnavailable() }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new CommercialAuthorityRefused(response.status)
      throw new CommercialAuthorityUnavailable()
    }
    if (!response.headers.get('cache-control')?.split(',').some(value => value.trim() === 'no-store')) {
      throw new CommercialAuthorityUnavailable()
    }
    try { return await response.json() as unknown } catch { throw new CommercialAuthorityUnavailable() }
  }

  const readEntitlement = async (
    organizationId: string, subject?: UoaProductActorSubject,
  ): Promise<ProductEntitlementV1 | ProductEntitlementManagerV1> => {
    if (subject && (subject.organizationId !== organizationId
      || !Number.isSafeInteger(subject.tokenVersion) || subject.tokenVersion < 0)) {
      throw new CommercialAuthorityUnavailable()
    }
    const payload = await request(subject ? BILLING_PRODUCT_ENTITLEMENT_PATH : BILLING_PRODUCT_BACKGROUND_PATH, {
      product: 'nessie', organisation_id: organizationId,
      ...(subject ? { team_id: subject.teamId, user_id: subject.userId } : {}),
    }, subject)
    if (!entitlementValidator(payload) || payload.product !== 'nessie'
      || payload.organisation_id !== organizationId
      || (subject ? payload.viewer === 'background' || payload.subject?.team_id !== subject.teamId
        || payload.subject?.user_id !== subject.userId : payload.viewer !== 'background' || payload.subject !== null)
      || (!subject && payload.seats.admitted)
      || Date.parse(payload.observed_at) > now() + 1000 || Date.parse(payload.valid_until) <= now()
      || Date.parse(payload.valid_until) - Date.parse(payload.observed_at) > 60_000
      || payload.full_access !== (payload.history_window_days === null)
      || payload.access !== (payload.full_access ? 'full' : 'limited')) throw new CommercialAuthorityUnavailable()
    const trialEnd = payload.trial_ends_at ? Date.parse(payload.trial_ends_at) : null
    const graceEnd = 'standing' in payload && payload.standing === 'grace' && payload.dunning
      ? Date.parse(payload.dunning.grace_ends_at) : null
    if ((trialEnd !== null && trialEnd > now() && Date.parse(payload.valid_until) > trialEnd)
      || (graceEnd !== null && graceEnd > now() && Date.parse(payload.valid_until) > graceEnd)) {
      throw new CommercialAuthorityUnavailable()
    }
    return payload
  }
  const entitlement = (
    organizationId: string, subject?: UoaProductActorSubject, options: { fresh?: boolean } = {},
  ): Promise<ProductEntitlementV1 | ProductEntitlementManagerV1> => {
    const fingerprint = createHash('sha256').update(JSON.stringify([
      env.UOA_BASE_URL, env.NESSIE_API_PUBLIC_URL, env.UOA_ENTITLEMENT_APP_KEY_NESSIE,
      env.UOA_COMMERCIAL_WORKER_APP_KEY_NESSIE, env.UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE,
    ])).digest('hex')
    if (fingerprint !== credentials) { recent.clear(); pending.clear(); credentials = fingerprint }
    const key = JSON.stringify([organizationId, subject ?? null])
    const generation = receiptGeneration
    for (const [cachedKey, value] of recent) if (Date.parse(value.valid_until) <= now()) recent.delete(cachedKey)
    const cached = recent.get(key)
    if (!options.fresh && cached) return Promise.resolve(cached)
    const inFlight = pending.get(key)
    if (inFlight) return inFlight
    const read = readEntitlement(organizationId, subject).then(value => {
      if (credentials === fingerprint && receiptGeneration === generation && Date.parse(value.valid_until) > now()) {
        if (recent.size >= 256) recent.delete(recent.keys().next().value ?? '')
        recent.set(key, value)
      }
      return value
    }).finally(() => { if (pending.get(key) === read) pending.delete(key) })
    pending.set(key, read)
    return read
  }
  return {
    entitlement,
    invalidateOrganizationReceipts: (organizationId: string): void => {
      receiptGeneration += 1
      for (const key of recent.keys()) if ((JSON.parse(key) as [string])[0] === organizationId) recent.delete(key)
      for (const key of pending.keys()) if ((JSON.parse(key) as [string])[0] === organizationId) pending.delete(key)
    },
    ensureStorage: async (organizationId: string, operationId: string, minimum: bigint): Promise<StorageEnsureV1> => {
      const payload = await request(BILLING_STORAGE_ENSURE_PATH, {
        product: 'nessie', organisation_id: organizationId, operation_id: operationId,
        minimum_capacity_bytes: minimum.toString(),
      })
      if (!storageValidator(payload) || payload.product !== 'nessie'
        || payload.organisation_id !== organizationId || payload.operation_id !== operationId
        || (payload.state === 'admitted' && BigInt(payload.capacity_bytes) < minimum)) {
        throw new CommercialAuthorityUnavailable()
      }
      return payload
    },
    observeStorage: async (body: StorageObservationRequestV1): Promise<void> => {
      const value = await request(BILLING_STORAGE_OBSERVATION_PATH, body)
      const payload = value as { accepted?: unknown; superseded?: unknown; revision?: unknown } | null
      if (!payload || Object.keys(payload).length !== 3 || payload.accepted !== true
        || typeof payload.superseded !== 'boolean' || typeof payload.revision !== 'string'
        || !/^(0|[1-9][0-9]{0,18})$/.test(payload.revision)
        || BigInt(payload.revision) < BigInt(body.revision)) throw new CommercialAuthorityUnavailable()
    },
    events: async (organizationId: string): Promise<CommercialEventsV1> => {
      const payload = await request(BILLING_COMMERCIAL_EVENTS_PATH,
        { product: 'nessie', organisation_id: organizationId })
      if (!eventsValidator(payload) || payload.events.some(event => event.product !== 'nessie'
        || event.organisation_id !== organizationId)) throw new CommercialAuthorityUnavailable()
      return payload
    },
    acknowledge: async (body: CommercialAcknowledgementV1): Promise<void> => {
      const value = await request(BILLING_COMMERCIAL_ACK_PATH, body)
      if (!value || typeof value !== 'object' || Object.keys(value).length !== 1
        || !('accepted' in value) || value.accepted !== true) throw new CommercialAuthorityUnavailable()
    },
    phoneRelease: async (organizationId: string, incidentId: string): Promise<PhoneReleaseVerdictV1> => {
      const requestedAt = now()
      const payload = await request(BILLING_PHONE_RELEASE_PATH,
        { product: 'nessie', organisation_id: organizationId, incident_id: incidentId })
      if (!phoneValidator(payload) || payload.product !== 'nessie'
        || payload.organisation_id !== organizationId || payload.incident_id !== incidentId
        || Date.parse(payload.valid_until) <= now() || Date.parse(payload.valid_until) > requestedAt + 10_000
        || (payload.authorized && (!payload.account_sid || !payload.phone_number_sid))) {
        throw new CommercialAuthorityUnavailable()
      }
      return payload
    },
  }
}

/** Bounded volatile read projections are not shared authority or durable commercial records.
 * Weak ownership by the Prisma instance also releases them on shutdown/test disposal. */
const commercialReaders = new WeakMap<object, ReturnType<typeof createCommercialClient>>()
export const commercialClientFor = (prisma: object): ReturnType<typeof createCommercialClient> => {
  const existing = commercialReaders.get(prisma)
  if (existing) return existing
  const reader = createCommercialClient()
  commercialReaders.set(prisma, reader)
  return reader
}
