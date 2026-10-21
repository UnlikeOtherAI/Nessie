import {
  createPrivateKey,
  randomUUID,
  type KeyObject,
} from 'node:crypto'
import { signBillingActor, type BillingActorSettings } from './uoa-billing-actor.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_CREDITS_PROTOCOL_HEADER,
  BILLING_CREDITS_PROTOCOL_VERSION,
  BILLING_CREDITS_AUTO_TOP_UP_SETUP_PATH,
  BILLING_CREDITS_AUTO_TOP_UP_UPDATE_PATH,
  BILLING_CREDITS_READ_PATH,
  BILLING_CREDITS_TOP_UP_PATH,
  BILLING_LOCALE_HEADER,
  BILLING_PRESENTATION_HEADER,
  BILLING_PRESENTATION_VERSION,
  BILLING_ORG_REGION_PATH,
  BILLING_REGION_PROTOCOL_HEADER,
  BILLING_REGION_PROTOCOL_VERSION,
  BILLING_SMS_PATHS,
  BILLING_VOICE_PATHS,
  type BillingCustomerLocale,
} from '@unlikeotherai/billing-statement-protocol'
import {
  safeFetch,
  type PinnedFetch,
  type ResolveHost,
  type UoaAssuranceResolver,
} from '@nessie/runtime'
import {
  BillingTeamError,
  resolveBillingTeam,
  type BillingTeamPrisma,
} from './billing-team.js'
import {
  invalidUoaBillingResponse, readUoaBillingJson, UoaBillingError, uoaBillingRefusal,
} from './uoa-billing-errors.js'

export { invalidUoaBillingResponse, UoaBillingError } from './uoa-billing-errors.js'

export const NESSIE_UOA_BILLING_APP_KEY_ENV =
  'UOA_BILLING_APP_KEY_NESSIE'
export const NESSIE_UOA_BILLING_ACTOR_KEY_ENV =
  'UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE'

const NESSIE_PRODUCT = 'nessie'
const DEFAULT_UOA_BASE_URL = 'https://authentication.unlikeotherai.com'

type PrivateActorJwk = {
  alg?: string
  d: string
  e: string
  kid: string
  kty: 'RSA'
  n: string
  use?: string
}

type BillingSettings = BillingActorSettings & {
  appKey: string
  baseUrl: string
}

export type UoaBillingSubject = {
  organizationId: string
  teamId: string
  tokenVersion: number
  userId: string
  assuranceCredentialId?: string
}

export type UoaBillingClientDeps = {
  assuranceResolver?: UoaAssuranceResolver
  env?: NodeJS.ProcessEnv
  fetchImpl?: PinnedFetch
  resolveHost?: ResolveHost
  now?: () => number
  randomId?: () => string
  presentationLocale?: BillingCustomerLocale
}

export type UoaBillingClient = {
  registerNativeScope: (scope: {
    product: 'nessie'
    organization_id: string
    team_id: string
    scope_type: 'project' | 'run'
    scope_id: string
    created_at: string
    owner_sub: string | null
  }) => Promise<void>
  requestJson: (
    method: 'GET' | 'PUT' | 'DELETE',
    path: string,
    body?: Readonly<Record<string, unknown>>,
    query?: Readonly<Record<string, string>>,
  ) => Promise<unknown>
  post: (
    path: string,
    body: Readonly<Record<string, unknown>>,
  ) => Promise<unknown>
  postNoContent: (
    path: string,
    body: Readonly<Record<string, unknown>>,
  ) => Promise<void>
  postDocument: (
    path: string,
    body: Readonly<Record<string, unknown>>,
  ) => Promise<{ bytes: Buffer; contentType: 'application/pdf' | 'text/csv' }>
  subject: UoaBillingSubject
}

export const createUoaBillingSubjectBody = (
  subject: UoaBillingSubject,
): Record<string, string> => ({
  product: NESSIE_PRODUCT,
  organisation_id: subject.organizationId,
  team_id: subject.teamId,
  user_id: subject.userId,
})

const envValue = (
  env: NodeJS.ProcessEnv,
  name: string,
): string | null => env[name]?.trim() || null

const normalizeOrigin = (
  value: string,
  name: string,
  allowHttp: boolean,
): string => {
  try {
    const url = new URL(value)
    if (
      (!allowHttp && url.protocol !== 'https:')
      || (allowHttp && !['http:', 'https:'].includes(url.protocol))
      || url.username
      || url.password
      || url.pathname !== '/'
      || url.search
      || url.hash
    ) {
      throw new Error('invalid')
    }
    return url.toString().replace(/\/$/, '')
  } catch {
    throw new UoaBillingError(
      'UOA_BILLING_UNCONFIGURED',
      `${name} must be a credential-free ${allowHttp ? 'HTTP(S)' : 'HTTPS'} origin.`,
      503,
    )
  }
}

const parsePrivateActorKey = (value: string): {
  key: KeyObject
  keyId: string
} => {
  try {
    const parsed = JSON.parse(value) as PrivateActorJwk
    if (
      parsed.kty !== 'RSA'
      || !parsed.kid
      || !parsed.n
      || !parsed.e
      || !parsed.d
      || (parsed.alg && parsed.alg !== 'RS256')
      || (parsed.use && parsed.use !== 'sig')
    ) {
      throw new Error('invalid')
    }
    return {
      key: createPrivateKey({ format: 'jwk', key: parsed }),
      keyId: parsed.kid,
    }
  } catch {
    throw new UoaBillingError(
      'UOA_BILLING_UNCONFIGURED',
      `${NESSIE_UOA_BILLING_ACTOR_KEY_ENV} must be a private RS256 JWK with a kid.`,
      503,
    )
  }
}

const loadBillingSettings = (
  env: NodeJS.ProcessEnv,
): BillingSettings => {
  const appKey = envValue(env, NESSIE_UOA_BILLING_APP_KEY_ENV)
  const privateJwk = envValue(env, NESSIE_UOA_BILLING_ACTOR_KEY_ENV)
  if (!appKey || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(appKey) || !privateJwk) {
    throw new UoaBillingError(
      'UOA_BILLING_UNCONFIGURED',
      `Billing requires ${NESSIE_UOA_BILLING_APP_KEY_ENV} and ${NESSIE_UOA_BILLING_ACTOR_KEY_ENV}.`,
      503,
    )
  }
  const production = envValue(env, 'NODE_ENV') === 'production'
  const baseUrl = normalizeOrigin(
    envValue(env, 'UOA_BASE_URL') ?? DEFAULT_UOA_BASE_URL,
    'UOA_BASE_URL',
    !production,
  )
  const actorIssuer = normalizeOrigin(
    envValue(env, 'NESSIE_API_PUBLIC_URL') ?? 'http://localhost:5454',
    'NESSIE_API_PUBLIC_URL',
    !production,
  )
  const actor = parsePrivateActorKey(privateJwk)
  return {
    actorIssuer,
    clientDomain: envValue(env, 'UOA_DOMAIN') ?? undefined,
    actorKey: actor.key,
    actorKeyId: actor.keyId,
    appKey,
    baseUrl,
  }
}

/** Service-to-service telephone routing has no signed-in user actor. */
export const loadUoaTelephoneServiceSettings = (env: NodeJS.ProcessEnv = process.env) => {
  const settings = loadBillingSettings(env)
  const appKey = envValue(env, 'UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE')
  if (!appKey || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(appKey)) {
    throw new UoaBillingError('UOA_BILLING_UNCONFIGURED',
      'A Nessie customer lifecycle app key is required for telephone routing.', 503)
  }
  return { ...settings, appKey }
}

const mapTeamError = (error: BillingTeamError): never => {
  throw new UoaBillingError(
    error.code === 'BILLING_CONTEXT_MISMATCH'
      ? 'UOA_BILLING_CONTEXT_MISMATCH'
      : 'UOA_BILLING_SSO_REQUIRED',
    error.message,
    error.code === 'BILLING_CONTEXT_MISMATCH' ? 409 : 403,
  )
}

const billingUrl = (settings: BillingSettings, path: string): URL => {
  const url = new URL(path, `${settings.baseUrl}/`)
  const allowedPath =
    path.startsWith('/billing/v1/')
    || path === '/billing/v2/customer-statement'
    || /^\/apps\/v1\/nessie\/phone-profile\/(read|set|start|verify|remove|visibility)$/.test(path)
  if (
    !allowedPath
    || url.origin !== settings.baseUrl
    || url.pathname !== path
    || url.search
    || url.hash
  ) {
    throw new UoaBillingError(
      'UOA_BILLING_ACTION_INVALID',
      'UnlikeOtherAI returned an invalid billing action.',
      502,
    )
  }
  return url
}

const ORGANISATION_LIFECYCLE_PATHS: readonly string[] = ['/billing/v1/organisation-billing', BILLING_ORG_REGION_PATH]
/** The organisation-billing read and the region set negotiate the region protocol (1.1.0 adds `suggested_from`). */
const REGION_PROTOCOL_PATHS: ReadonlySet<string> = new Set(['/billing/v1/organisation-billing',
  BILLING_ORG_REGION_PATH])
/**
 * The credits read, a one-time top-up's checkout, and the setup and update of an automatic reload negotiate the
 * credits protocol: the read is what UOA answers in the region's currency, and each action picks from it.
 */
const CREDITS_PROTOCOL_PATHS: ReadonlySet<string> = new Set([BILLING_CREDITS_READ_PATH, BILLING_CREDITS_TOP_UP_PATH,
  BILLING_CREDITS_AUTO_TOP_UP_SETUP_PATH, BILLING_CREDITS_AUTO_TOP_UP_UPDATE_PATH])

const requestBilling = async (
  settings: BillingSettings,
  subject: UoaBillingSubject,
  path: string,
  body: Readonly<Record<string, unknown>>,
  deps: UoaBillingClientDeps,
  accept: 'json' | 'document' = 'json',
  method: 'POST' | 'GET' | 'PUT' | 'DELETE' = 'POST',
  query?: Readonly<Record<string, string>>,
  nativeScope?: Readonly<Record<string, unknown>>,
): Promise<Response> => {
  // Validate the path first: the assertion's audience is exactly the
  // endpoint this request hits, and a rejected action must never be signed.
  const url = billingUrl(settings, path)
  if (path.startsWith('/billing/v1/voice/') && path !== BILLING_VOICE_PATHS.grant) {
    throw new UoaBillingError('UOA_BILLING_ACTION_INVALID',
      'Voice runtime requests require the Voice machine key.', 502)
  }
  let appKey = settings.appKey
  // The organisation-billing read and the billing-region choice are customer-lifecycle actions at UOA.
  const organisationLifecycle = ORGANISATION_LIFECYCLE_PATHS.includes(path)
  if (path.startsWith('/billing/v1/sms/') || organisationLifecycle
    || path === BILLING_VOICE_PATHS.grant) {
    const entitlement = [BILLING_SMS_PATHS.quote, BILLING_SMS_PATHS.verifyQuote,
      BILLING_SMS_PATHS.numberStatus, BILLING_SMS_PATHS.reserve].includes(path as never)
    const lifecycle = organisationLifecycle || path === BILLING_VOICE_PATHS.grant
      || [BILLING_SMS_PATHS.numberBegin, BILLING_SMS_PATHS.standingHold,
        BILLING_SMS_PATHS.grant].includes(path as never)
    if (!entitlement && !lifecycle) throw new UoaBillingError('UOA_BILLING_ACTION_INVALID',
      'This SMS action requires its dedicated machine authority.', 502)
    const name = entitlement ? 'UOA_SMS_ENTITLEMENT_APP_KEY_NESSIE' : 'UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE'
    const key = envValue(deps.env ?? process.env, name)
    if (!key || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(key)) {
      throw new UoaBillingError('UOA_BILLING_UNCONFIGURED', `${name} is required for this billing action.`, 503)
    }
    appKey = key
  }
  if (path.startsWith('/apps/v1/nessie/phone-profile/')) {
    const key = envValue(deps.env ?? process.env, 'UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE')
    if (!key || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(key)) {
      throw new UoaBillingError('UOA_BILLING_UNCONFIGURED',
        'A Nessie customer lifecycle app key is required for the telephone profile.', 503)
    }
    appKey = key
  }
  if (query) url.search = new URLSearchParams(query).toString()
  if (subject.assuranceCredentialId && !settings.clientDomain) {
    throw new UoaBillingError('UOA_BILLING_UNCONFIGURED', 'UOA_DOMAIN is required for assured billing actors.', 503)
  }
  const nowSeconds = deps.now?.() ?? Math.floor(Date.now() / 1000)
  const actor = await signBillingActor(
    { ...settings, assuranceResolver: deps.assuranceResolver },
    subject,
    `${settings.baseUrl}${path}`,
    nowSeconds,
    deps.randomId?.() ?? randomUUID(),
    nativeScope,
  )
  let response: Response
  try {
    response = await safeFetch(
      url,
      {
        method,
        headers: {
          Accept: accept === 'document' ? 'application/pdf, text/csv' : 'application/json',
          'Cache-Control': 'no-store',
          'Content-Type': 'application/json',
          'X-UOA-Actor': actor,
          'X-UOA-App-Key': appKey,
          ...(deps.presentationLocale ? {
            [BILLING_PRESENTATION_HEADER]: BILLING_PRESENTATION_VERSION,
            [BILLING_LOCALE_HEADER]: deps.presentationLocale,
          } : {}),
          // Credits protocol 2.3.0: the read offers credits and automatic reloads in the billing region's
          // currency, and the action that picks one of them says so too.
          ...(CREDITS_PROTOCOL_PATHS.has(path) ? {
            [BILLING_CREDITS_PROTOCOL_HEADER]: BILLING_CREDITS_PROTOCOL_VERSION,
          } : {}),
          ...(REGION_PROTOCOL_PATHS.has(path) ? {
            [BILLING_REGION_PROTOCOL_HEADER]: BILLING_REGION_PROTOCOL_VERSION,
          } : {}),
        },
        ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
      },
      {
        fetchImpl: deps.fetchImpl,
        maxRedirects: 0,
        resolveHost: deps.resolveHost,
      },
    )
  } catch (error) {
    if (error instanceof UoaBillingError) throw error
    throw new UoaBillingError(
      'UOA_BILLING_UPSTREAM_REJECTED',
      'UnlikeOtherAI billing is temporarily unavailable.',
      502,
    )
  }
  if (!response.ok) throw await uoaBillingRefusal(response, path)
  return response
}

const clientForSubject = (
  settings: BillingSettings,
  subject: UoaBillingSubject,
  deps: UoaBillingClientDeps,
): UoaBillingClient => ({
  subject,
  registerNativeScope: async (scope) => {
    const path = '/billing/v1/credit-budgets/scopes'
    const response = await requestBilling(settings, subject, path, scope, deps,
      'json', 'POST', undefined, scope)
    const value = await readUoaBillingJson(response) as Record<string, unknown>
    if (response.status !== 201 || value.status !== 'registered'
      || value.scope_type !== scope.scope_type || value.scope_id !== scope.scope_id
      || value.created_at !== scope.created_at) {
      invalidUoaBillingResponse('an invalid native budget scope registration')
    }
  },
  requestJson: async (method, path, body = {}, query) =>
    readUoaBillingJson(await requestBilling(settings, subject, path, body, deps,
      'json', method, query)),
  post: async (path, body) =>
    readUoaBillingJson(await requestBilling(settings, subject, path, body, deps)),
  postDocument: async (path, body) => {
    const response = await requestBilling(settings, subject, path, body, deps, 'document')
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim()
    const cacheControl = response.headers.get('cache-control')?.toLowerCase() ?? ''
    const maxBytes = 20 * 1_024 * 1_024
    const advertisedLength = Number(response.headers.get('content-length'))
    if (response.status !== 200 || !cacheControl.includes('no-store')
      || (contentType !== 'application/pdf' && contentType !== 'text/csv')
      || (Number.isFinite(advertisedLength) && advertisedLength > maxBytes)) {
      await response.body?.cancel()
      return invalidUoaBillingResponse('invalid document metadata')
    }
    const chunks: Buffer[] = []
    let length = 0
    if (!response.body) return invalidUoaBillingResponse('an empty document')
    const reader = response.body.getReader()
    try {
      let part = await reader.read()
      while (!part.done) {
        const chunk = Buffer.from(part.value)
        length += chunk.length
        if (length > maxBytes) {
          await reader.cancel()
          return invalidUoaBillingResponse('an oversized document')
        }
        chunks.push(chunk)
        part = await reader.read()
      }
    } catch {
      await reader.cancel()
      return invalidUoaBillingResponse('an incomplete document')
    } finally {
      reader.releaseLock()
    }
    const bytes = Buffer.concat(chunks)
    if (bytes.length === 0 || (contentType === 'application/pdf'
      && !bytes.subarray(0, 5).equals(Buffer.from('%PDF-')))) {
      return invalidUoaBillingResponse('an invalid document')
    }
    return { bytes, contentType }
  },
  postNoContent: async (path, body) => {
    const response = await requestBilling(settings, subject, path, body, deps)
    const cacheDirectives = response.headers
      .get('cache-control')
      ?.toLowerCase()
      .split(',')
      .map((directive) => directive.trim())
      ?? []
    if (response.status !== 204 || !cacheDirectives.includes('no-store')) {
      throw new UoaBillingError(
        'UOA_BILLING_RESPONSE_INVALID',
        'UnlikeOtherAI billing returned an invalid no-content response.',
        502,
      )
    }
  },
})

export const createUoaBillingClient = async (
  prisma: BillingTeamPrisma,
  actorContext: AuthorizedActionContext,
  deps: UoaBillingClientDeps = {},
): Promise<UoaBillingClient> => {
  const settings = loadBillingSettings(deps.env ?? process.env)
  let team: Awaited<ReturnType<typeof resolveBillingTeam>>
  try {
    team = await resolveBillingTeam(prisma, actorContext)
  } catch (error) {
    if (error instanceof BillingTeamError) return mapTeamError(error)
    throw error
  }
  const subject = {
    organizationId: team.sessionIdentity.organizationId,
    teamId: team.sessionIdentity.teamId,
    tokenVersion: team.sessionIdentity.tokenVersion,
    assuranceCredentialId: team.sessionIdentity.assuranceCredentialId,
    userId: team.sessionIdentity.subject,
  }
  return clientForSubject(settings, subject, deps)
}

export const confirmUoaDirectServiceAccess = async (
  subject: UoaBillingSubject,
  deps: UoaBillingClientDeps = {},
): Promise<void> => {
  const settings = loadBillingSettings(deps.env ?? process.env)
  const response = await requestBilling(
    settings,
    subject,
    '/billing/v1/service-access/confirm',
    {
      product: NESSIE_PRODUCT,
      organisation_id: subject.organizationId,
      team_id: subject.teamId,
      user_id: subject.userId,
    },
    deps,
  )
  if (
    response.status !== 204
    || !response.headers.get('cache-control')?.toLowerCase().includes('no-store')
  ) {
    throw new UoaBillingError(
      'UOA_BILLING_RESPONSE_INVALID',
      'UnlikeOtherAI returned an invalid service-access confirmation.',
      502,
    )
  }
}
