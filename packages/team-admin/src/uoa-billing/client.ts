import { loadTelephoneRoutingSettings } from '../telephone-sms-admission.js'
import { randomUUID } from 'node:crypto'
import { signBillingActor } from './actor.js'
import { envValue, loadBillingSettings, type BillingSettings } from './settings.js'
export { NESSIE_UOA_BILLING_APP_KEY_ENV, NESSIE_UOA_BILLING_ACTOR_KEY_ENV } from './settings.js'
import { billingProtocolHeaders } from './protocol-headers.js'
import { assertOrganisationFinancialPath } from './financial-paths.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  BILLING_ORG_REGION_PATH,
  BILLING_TEAM_OVERVIEW_PATH,
  BILLING_CREDIT_FUNDING_REQUEST_PATH,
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
  billingTeamRefusal,
  resolveBillingTeam,
  type BillingTeamPrisma,
} from './team.js'
import {
  invalidUoaBillingResponse, readUoaBillingJson, UoaBillingError, uoaBillingRefusal,
} from './errors.js'

const NESSIE_PRODUCT = 'nessie'

export type UoaBillingSubject = {
  organizationId: string
  teamId: string
  tokenVersion: number
  userId: string
  assuranceCredentialId?: string
}

export type UoaOrganisationBillingSubject = Omit<UoaBillingSubject, 'teamId'> & {
  teamId: string | null
  financialScope: 'organisation'
  /** Immutable custody provenance, independent of the financial subject. */
  assuranceTeamId: string
}
export type BillingRequestSubject = UoaBillingSubject | UoaOrganisationBillingSubject

export type UoaBillingClientDeps = {
  assuranceResolver?: UoaAssuranceResolver
  env?: NodeJS.ProcessEnv
  fetchImpl?: PinnedFetch
  resolveHost?: ResolveHost
  now?: () => number
  randomId?: () => string
  presentationLocale?: BillingCustomerLocale
  authorityProtocol?: boolean
}

export type UoaBillingClient<Subject extends BillingRequestSubject = UoaBillingSubject> = {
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
  subject: Subject
}

export type UoaOrganisationBillingClient = UoaBillingClient<UoaOrganisationBillingSubject>

export const createUoaBillingSubjectBody = <Subject extends BillingRequestSubject>(
  subject: Subject,
): { product: string; organisation_id: string; team_id: Subject['teamId']; user_id: string } => ({
  product: NESSIE_PRODUCT,
  organisation_id: subject.organizationId,
  team_id: subject.teamId,
  user_id: subject.userId,
})

/** Service-to-service telephone routing has no signed-in user actor. */
export const loadUoaTelephoneServiceSettings = (env: NodeJS.ProcessEnv = process.env) => {
  try { return loadTelephoneRoutingSettings(env) } catch {
    throw new UoaBillingError('UOA_BILLING_UNCONFIGURED', 'Telephone routing service is not configured.', 503)
  }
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

const CUSTOMER_LIFECYCLE_PATHS: readonly string[] = [
  '/billing/v1/organisation-billing', BILLING_ORG_REGION_PATH, '/billing/v1/model-prices',
  '/billing/v1/organisation/access',
  '/billing/v1/organisation/capabilities', '/billing/v1/organisation/overview',
  '/billing/v1/credits/funding-request', BILLING_TEAM_OVERVIEW_PATH,
]
const requestBilling = async (
  settings: BillingSettings,
  subject: BillingRequestSubject,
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
  if ('financialScope' in subject) assertOrganisationFinancialPath(path)
  else if (subject.teamId === null) throw new UoaBillingError('UOA_BILLING_ACTION_INVALID',
    'A team actor requires an exact team.', 502)
  if (path.startsWith('/billing/v1/voice/') && path !== BILLING_VOICE_PATHS.grant) {
    throw new UoaBillingError('UOA_BILLING_ACTION_INVALID',
      'Voice runtime requests require the Voice machine key.', 502)
  }
  let appKey = settings.appKey
  // Billing views, region choice and advisory model prices use UOA's customer-lifecycle authority.
  const customerLifecycle = 'financialScope' in subject || CUSTOMER_LIFECYCLE_PATHS.includes(path)
  if (path.startsWith('/billing/v1/sms/') || customerLifecycle
    || path === BILLING_VOICE_PATHS.grant) {
    const entitlement = [BILLING_SMS_PATHS.quote, BILLING_SMS_PATHS.verifyQuote,
      BILLING_SMS_PATHS.numberStatus, BILLING_SMS_PATHS.reserve].includes(path as never)
    const lifecycle = customerLifecycle || path === BILLING_VOICE_PATHS.grant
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
        signal: AbortSignal.timeout(30_000),
        headers: {
          Accept: accept === 'document' ? 'application/pdf, text/csv' : 'application/json',
          'Cache-Control': 'no-store',
          'Content-Type': 'application/json',
          'X-UOA-Actor': actor,
          'X-UOA-App-Key': appKey,
          ...billingProtocolHeaders(path, deps.presentationLocale, deps.authorityProtocol),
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

export const clientForSubject = <Subject extends BillingRequestSubject>(
  settings: BillingSettings,
  subject: Subject,
  deps: UoaBillingClientDeps,
): UoaBillingClient<Subject> => ({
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

const selectedTeamSubject = async (
  prisma: BillingTeamPrisma,
  actorContext: AuthorizedActionContext,
): Promise<UoaBillingSubject> => {
  let team: Awaited<ReturnType<typeof resolveBillingTeam>>
  try {
    team = await resolveBillingTeam(prisma, actorContext)
  } catch (error) {
    if (error instanceof BillingTeamError) return billingTeamRefusal(error)
    throw error
  }
  return {
    organizationId: team.sessionIdentity.organizationId,
    teamId: team.sessionIdentity.teamId,
    tokenVersion: team.sessionIdentity.tokenVersion,
    assuranceCredentialId: team.sessionIdentity.assuranceCredentialId,
    userId: team.sessionIdentity.subject,
  }
}

export const createUoaBillingClient = async (
  prisma: BillingTeamPrisma, actorContext: AuthorizedActionContext, deps: UoaBillingClientDeps = {},
): Promise<UoaBillingClient> => {
  const settings = loadBillingSettings(deps.env ?? process.env)
  return clientForSubject(settings, await selectedTeamSubject(prisma, actorContext), deps)
}

/** One nonfinancial member notification: no general client or financial actor is exposed. */
export const requestUoaBillingFunding = async (
  prisma: BillingTeamPrisma, actor: AuthorizedActionContext, deps: UoaBillingClientDeps = {},
): Promise<unknown> => {
  const settings = loadBillingSettings(deps.env ?? process.env, 'customer_lifecycle')
  const subject = await selectedTeamSubject(prisma, actor)
  return clientForSubject(settings, subject, deps).post(
    BILLING_CREDIT_FUNDING_REQUEST_PATH, createUoaBillingSubjectBody(subject))
}

/** Read-only selected-team attribution uses the existing lifecycle key and custody. */
export const requestUoaBillingTeamOverview = async (
  prisma: BillingTeamPrisma, actor: AuthorizedActionContext, billingMonth: string | undefined,
  deps: UoaBillingClientDeps = {},
): Promise<unknown> => {
  const settings = loadBillingSettings(deps.env ?? process.env, 'customer_lifecycle')
  const subject = await selectedTeamSubject(prisma, actor)
  return clientForSubject(settings, subject, deps).post(BILLING_TEAM_OVERVIEW_PATH, {
    ...createUoaBillingSubjectBody(subject), ...(billingMonth ? { billing_month: billingMonth } : {}),
  })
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
