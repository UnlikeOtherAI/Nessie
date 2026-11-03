import {
  createUoaSubjectAssertion,
  type UoaDelegatedIdentitySettings,
  type UoaSubjectAssertionIdentity,
} from './uoa-delegated-identity.js'
import { requestUoaOrganization, type UoaOrgRequestDeps } from './uoa-org-request.js'

type InFlightReads = Map<string, Promise<unknown>>

declare const requestScopeBrand: unique symbol
/** Opaque, explicitly retired scope for the reads of one admitted HTTP request. */
export type UoaOrgMeRequestScope = { readonly [requestScopeBrand]: true }
type ScopedRead = {
  key: string
  transport: Omit<UoaOrgRequestDeps, 'subjectAssertion'>
  read: Promise<unknown>
}
const requestReads = new WeakMap<UoaOrgMeRequestScope, { value?: ScopedRead }>()

export const createUoaOrgMeRequestScope = (): UoaOrgMeRequestScope => {
  const scope = Object.freeze(Object.create(null)) as UoaOrgMeRequestScope
  requestReads.set(scope, {})
  return scope
}

/** Retired scopes refuse use, including callbacks which escaped the request. */
export const retireUoaOrgMeRequestScope = (scope: UoaOrgMeRequestScope): void => {
  requestReads.delete(scope)
}

export class UoaOrgMeRequestScopeError extends Error {}

type ReadTables = { production: InFlightReads; injected: WeakMap<object, InFlightReads> }
const legacyReads: ReadTables = { production: new Map(), injected: new WeakMap() }
const resolverReads = new WeakMap<object, ReadTables>()

const readsFor = (deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'>): InFlightReads => {
  let tables = deps.assuranceResolver ? resolverReads.get(deps.assuranceResolver) : legacyReads
  if (!tables) {
    tables = { production: new Map(), injected: new WeakMap() }
    resolverReads.set(deps.assuranceResolver!, tables)
  }
  const transport = deps.fetchImpl ?? deps.resolveHost
  if (!transport) return tables.production
  let reads = tables.injected.get(transport)
  if (!reads) {
    reads = new Map()
    tables.injected.set(transport, reads)
  }
  return reads
}

const readKey = (settings: UoaDelegatedIdentitySettings, identity: UoaSubjectAssertionIdentity): string =>
  JSON.stringify([
    settings.authBaseUrl,
    settings.sourceDomain,
    settings.configUrl,
    identity.subject,
    identity.organizationId,
    identity.teamId,
    identity.tokenVersion,
    identity.assuranceCredentialId,
  ])

const liveScope = (scope: UoaOrgMeRequestScope | undefined): { value?: ScopedRead } | undefined => {
  const scoped = scope ? requestReads.get(scope) : undefined
  if (scope && !scoped) throw new UoaOrgMeRequestScopeError('UOA_REQUEST_SCOPE_RETIRED')
  return scoped
}

/** A scope serves exactly one identity over exactly one transport. */
const sameRead = (previous: ScopedRead, key: string,
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'>): ScopedRead => {
  if (previous.key !== key || previous.transport.fetchImpl !== deps.fetchImpl
    || previous.transport.resolveHost !== deps.resolveHost
    || previous.transport.assuranceResolver !== deps.assuranceResolver) {
    throw new UoaOrgMeRequestScopeError('UOA_REQUEST_SCOPE_IDENTITY_MISMATCH')
  }
  return previous
}

/**
 * One live `GET /org/me` for a UOA subject acting in one organisation and team.
 *
 * Every authenticated request, run dispatch and entitlement recheck asks UOA
 * this same question, and a single page load or event replay asks it dozens of
 * times in the same instant. Reads for the same subject, organisation, team and
 * credential epoch that start while one is already in flight share that read:
 * its answer (or refusal, or outage) is what each of them would have received.
 * Without an explicit request scope nothing outlives the read. A request scope
 * retains one exact answer until its HTTP response ends: either the read made
 * through it, or the answer request admission's bounded verdict was derived
 * from (`adoptUoaOrgMeRead`), which is never older than that verdict's
 * absolute deadline (at most sixty seconds). A caller that joins a read
 * already in flight receives the answer UOA gave when that read began, which
 * can be up to one UOA round trip older than its own arrival (bounded by the
 * request timeout in `uoa-org-request.ts`).
 */
export const readUoaOrgMe = (
  settings: UoaDelegatedIdentitySettings,
  identity: UoaSubjectAssertionIdentity,
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'> = {},
  scope?: UoaOrgMeRequestScope,
): Promise<unknown> => {
  deps = { ...deps, assuranceResolver: deps.assuranceResolver ?? settings.assuranceResolver }
  const reads = readsFor(deps)
  const key = readKey(settings, identity)
  const scoped = liveScope(scope)
  if (scoped?.value) return sameRead(scoped.value, key, deps).read
  const inFlight = reads.get(key)
  if (inFlight) {
    if (scoped) scoped.value = { key, transport: deps, read: inFlight }
    return inFlight
  }

  const read = createUoaSubjectAssertion({ ...settings,
    assuranceResolver: deps.assuranceResolver ?? settings.assuranceResolver }, identity, `${settings.authBaseUrl}/org`)
    .then(subjectAssertion => requestUoaOrganization(settings, '/org/me', { method: 'GET' }, {
      ...deps, subjectAssertion,
    })).finally(() => {
    reads.delete(key)
  })
  reads.set(key, read)
  if (scoped) scoped.value = { key, transport: deps, read }
  return read
}

/**
 * Gives a live, still empty request scope the `/org/me` answer this process
 * already holds for exactly that identity and transport, so the request's own
 * reads (Me's directory and profile, a reviewed handler's roster) ask UOA
 * nothing further. The caller owns the answer's freshness: request admission
 * adopts only the read its unexpired bounded verdict was derived from. Each
 * scope receives its own copy, so no reader can change what another sees.
 */
export const adoptUoaOrgMeRead = (
  scope: UoaOrgMeRequestScope,
  settings: UoaDelegatedIdentitySettings,
  identity: UoaSubjectAssertionIdentity,
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'>,
  payload: unknown,
): void => {
  deps = { ...deps, assuranceResolver: deps.assuranceResolver ?? settings.assuranceResolver }
  const key = readKey(settings, identity)
  const scoped = liveScope(scope)!
  if (scoped.value) {
    sameRead(scoped.value, key, deps)
    return
  }
  scoped.value = { key, transport: deps, read: Promise.resolve(structuredClone(payload)) }
}
