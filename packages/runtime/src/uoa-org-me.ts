import {
  createUoaSubjectAssertion,
  type UoaDelegatedIdentitySettings,
  type UoaSubjectAssertionIdentity,
} from './uoa-delegated-identity.js'
import { timeSharedUoaRead } from './request-timing.js'
import { requestUoaOrganization, type UoaOrgRequestDeps } from './uoa-org-request.js'

type InFlightReads = Map<string, Promise<unknown>>

declare const requestScopeBrand: unique symbol
/** Opaque scope for an admission answer or the reads of one admitted HTTP request. */
export type UoaOrgMeRequestScope = { readonly [requestScopeBrand]: true }
type ScopedRead = {
  key: string
  transport: Omit<UoaOrgRequestDeps, 'subjectAssertion'>
  read: Promise<unknown>
  deadline?: number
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

/** Only admission may transfer its own answer, after checking the same original scope and custody. */
export const shareUoaOrgMeRequestScope = (
  source: UoaOrgMeRequestScope, target?: UoaOrgMeRequestScope, deadline?: number,
): void => {
  if (!target) return
  const from = requestReads.get(source)
  const to = requestReads.get(target)
  if (!from || !to) throw new UoaOrgMeRequestScopeError('UOA_REQUEST_SCOPE_RETIRED')
  if (to.value && to.value.key !== from.value?.key) {
    throw new UoaOrgMeRequestScopeError('UOA_REQUEST_SCOPE_IDENTITY_MISMATCH')
  }
  const originalDeadline = from.value?.deadline
  const boundedDeadline = originalDeadline === undefined ? deadline
    : deadline === undefined ? originalDeadline : Math.min(originalDeadline, deadline)
  to.value = from.value ? { ...from.value, deadline: boundedDeadline } : undefined
}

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

/**
 * One live `GET /org/me` for a UOA subject acting in one organisation and team.
 *
 * Every authenticated request, run dispatch and entitlement recheck asks UOA
 * this same question, and a single page load or event replay asks it dozens of
 * times in the same instant. Reads for the same subject, organisation, team and
 * credential epoch that start while one is already in flight share that read:
 * its answer (or refusal, or outage) is what each of them would have received.
 * Without an explicit scope nothing outlives the read. HTTP admission may carry
 * its exact answer into a GET/HEAD scope inside the decision's existing deadline.
 * The transferred answer carries that absolute deadline: a delayed handler asks
 * again once it expires. A request's own fresh answer lasts until its response
 * ends. Writes and upgrades receive no reusable HTTP read scope.
 * A caller that joins a read
 * already in flight receives the answer UOA gave when that read began, which
 * can be up to one UOA round trip older than its own arrival (bounded by the
 * request timeout in `uoa-org-request.ts`): revocation freshness degrades by
 * at most that window, never more.
 */
export const readUoaOrgMe = (
  settings: UoaDelegatedIdentitySettings,
  identity: UoaSubjectAssertionIdentity,
  deps: Omit<UoaOrgRequestDeps, 'subjectAssertion'> = {},
  scope?: UoaOrgMeRequestScope,
): Promise<unknown> => {
  deps = { ...deps, assuranceResolver: deps.assuranceResolver ?? settings.assuranceResolver }
  const reads = readsFor(deps)
  const key = JSON.stringify([
    settings.authBaseUrl,
    settings.sourceDomain,
    settings.configUrl,
    identity.subject,
    identity.organizationId,
    identity.teamId,
    identity.tokenVersion,
    identity.assuranceCredentialId,
  ])
  const scoped = scope ? requestReads.get(scope) : undefined
  if (scope && !scoped) throw new UoaOrgMeRequestScopeError('UOA_REQUEST_SCOPE_RETIRED')
  if (scoped?.value) {
    const previous = scoped.value
    if (previous.key !== key || previous.transport.fetchImpl !== deps.fetchImpl
      || previous.transport.resolveHost !== deps.resolveHost
      || previous.transport.assuranceResolver !== deps.assuranceResolver) {
      throw new UoaOrgMeRequestScopeError('UOA_REQUEST_SCOPE_IDENTITY_MISMATCH')
    }
    if (previous.deadline === undefined || previous.deadline > Date.now()) {
      return previous.read.then(structuredClone)
    }
    // A slow handler cannot carry a held admission answer beyond its absolute deadline.
    scoped.value = undefined
  }
  const inFlight = reads.get(key)
  if (inFlight) {
    if (scoped) scoped.value = { key, transport: deps, read: inFlight }
    return timeSharedUoaRead(inFlight).then(structuredClone)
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
  return read.then(structuredClone)
}
