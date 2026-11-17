import { readUoaHumanReferences } from './uoa-human-references.js'
import { readHumanAuthoritySources, type HumanReadSource } from './uoa-human-read-source.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { loadUoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { validateUoaAssurance } from './uoa-assurance-validation.js'
import { resolveUoaAssuranceReference, type UoaAssuranceResolver } from './uoa-assurance-custody.js'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from './uoa-org-request.js'
import { resolveLiveEntitlementDecision, type LiveEntitlements,
  type ResolveLiveEntitlementsDeps, type UoaLiveEntitlementsPrisma } from './uoa-live-entitlements.js'
import { registerUoaLiveCache } from './uoa-live-cache.js'
import { createUoaOrgMeRequestScope, shareUoaOrgMeRequestScope, type UoaOrgMeRequestScope } from './uoa-org-me.js'
import { timeSharedUoaRead } from './request-timing.js'

export type HumanAuthorityScope = {
  organizationId: string
  teamId: string
  userId: string
  uoaIdentity?: UoaSessionIdentity
}
export type HumanAuthorityDecision =
  | { status: 'allowed'; entitlements: Exclude<LiveEntitlements, { kind: 'denied' }>; recheckBy: Date | null }
  | { status: 'denied'; interactionRequired: boolean }
  | { status: 'unavailable' }
declare const receiptBrand: unique symbol
export type HumanAuthorityReceipt = { readonly [receiptBrand]: true }
export type PreparedHumanAuthorityAdmission = { decision: HumanAuthorityDecision; receipt?: HumanAuthorityReceipt }
export type HumanAuthorityPrepareOptions = {
  /** Ask UOA again even inside a reusable decision's deadline: writes, upgrades and grants. */
  fresh?: boolean
  /** The admitted HTTP request's scope, so its handler reuses this admission's `/org/me` answer. */
  uoaReadScope?: UoaOrgMeRequestScope
  /**
   * Shortest life the receipt may start with; a held decision with less left is
   * read afresh. A worker consumes its receipt after a tool's own work, so one
   * cut from a nearly spent decision expired mid-call.
   */
  minRemainingMs?: number
}
export type HumanAuthorityReadOptions = {
  /** Ordered alternatives for one standing owner; stop after the first admitted original. */
  alternatives?: readonly (readonly number[])[]
  /** Captured host originals are required even when they also occur among editor alternatives. */
  required?: readonly number[]
}
export type HumanAuthorityAdmission = {
  readonly assuranceResolver?: UoaAssuranceResolver
  (scope: HumanAuthorityScope): Promise<HumanAuthorityDecision>
  prepare(scope: HumanAuthorityScope, options?: HumanAuthorityPrepareOptions): Promise<PreparedHumanAuthorityAdmission>
  consume(prisma: HumanAuthorityAdmissionDb, scope: HumanAuthorityScope, receipt: HumanAuthorityReceipt):
    Promise<HumanAuthorityDecision | { status: 'expired' }>
  /** Read-only page projection; exact sources/custody are checked in two set reads around admission. */
  readMany?(scopes: readonly HumanAuthorityScope[], options?: HumanAuthorityReadOptions):
    Promise<HumanAuthorityDecision[]>
}

export type HumanAuthorityAdmissionDb = UoaLiveEntitlementsPrisma & Pick<PrismaClient, 'team' | 'uoaAssuranceCredential' | '$queryRaw'>
type Allowed = Extract<HumanAuthorityDecision, { status: 'allowed' }>
const copyAllowed = (value: Allowed): Allowed => ({ status: 'allowed',
  recheckBy: value.recheckBy ? new Date(value.recheckBy.getTime()) : null,
  entitlements: value.entitlements.kind === 'uoa' ? { ...value.entitlements,
    teamIds: [...value.entitlements.teamIds], teamRoles: { ...value.entitlements.teamRoles } }
    : { ...value.entitlements },
})
type LockedCustody = { id: string; subject: string; organizationId: string; teamId: string; tokenVersion: number;
  clientDomain: string | null; revokedAt: Date | null; expiresAt: Date }


/** App-owned bounded decisions. Every use still checks exact local custody and stable references.
 * Cached deadlines are absolute UOA deadlines; hops never move them forward. A UOA revocation
 * signal (`invalidateUoaLiveCaches`) drops them and orphans any read already in flight.
 */
export const createUoaHumanAdmission = (
  prisma: HumanAuthorityAdmissionDb, deps: ResolveLiveEntitlementsDeps = {}, clock: () => number = Date.now,
): HumanAuthorityAdmission => {
  type Pending = { read: Promise<HumanAuthorityDecision>; externalOrgId: string;
    invalidated: boolean; readScope: UoaOrgMeRequestScope }
  const decisions = {
    allowed: new Map<string, { result: Allowed; deadline: number; externalOrgId: string;
      readScope: UoaOrgMeRequestScope }>(),
    inFlight: new Map<string, Pending>(),
    invalidateOrganization(externalOrgId: string) {
      for (const [key, entry] of decisions.allowed) {
        if (entry.externalOrgId === externalOrgId) decisions.allowed.delete(key)
      }
      for (const [key, entry] of decisions.inFlight) {
        if (entry.externalOrgId !== externalOrgId) continue
        entry.invalidated = true
        decisions.inFlight.delete(key)
      }
    },
    invalidateAll() {
      decisions.allowed.clear()
      for (const entry of decisions.inFlight.values()) entry.invalidated = true
      decisions.inFlight.clear()
    },
  }
  // Held weakly by the registry: `check` reaches the maps only through `decisions`, keeping it alive.
  registerUoaLiveCache(decisions)
  const receipts = new WeakMap<HumanAuthorityReceipt, { key: string; result: Allowed; deadline: number | null }>()
  const scopeKey = (scope: HumanAuthorityScope) => JSON.stringify([scope.organizationId, scope.teamId, scope.userId,
    scope.uoaIdentity?.subject, scope.uoaIdentity?.organizationId, scope.uoaIdentity?.teamId,
    scope.uoaIdentity?.tokenVersion, scope.uoaIdentity?.assuranceCredentialId])
  const check = async (
    scope: HumanAuthorityScope, options: HumanAuthorityPrepareOptions = {}, source?: HumanReadSource,
  ):
    Promise<HumanAuthorityDecision> => {
    const references = source?.references ?? (scope.uoaIdentity ? await readUoaHumanReferences(prisma, scope) : null)
    const [organization, principal, team] = source || scope.uoaIdentity
      ? [references?.organization, references?.principal, references?.team] as const
      : await Promise.all([
      prisma.organization.findUnique({ where: { id: scope.organizationId }, select: { externalOrgId: true } }),
      prisma.user.findUnique({ where: { id: scope.userId }, select: { uoaSub: true } }),
      prisma.team.findFirst({ where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
        select: { externalOrgId: true, externalTeamId: true, systemManaged: true } }),
    ])
    if (!organization || !principal || !team || team.systemManaged) return { status: 'denied', interactionRequired: false }
    const identity = scope.uoaIdentity
    if (!organization.externalOrgId) {
      if (principal.uoaSub !== null || identity || team.externalOrgId || team.externalTeamId) {
        return { status: 'denied', interactionRequired: false }
      }
      const local = await resolveLiveEntitlementDecision(source?.db ?? prisma, scope, deps)
      return local.status === 'allowed' ? { ...local, recheckBy: null }
        : local.status === 'unavailable' ? local : { status: 'denied', interactionRequired: false }
    }
    if (!identity?.assuranceCredentialId || identity.tokenVersion === null
      || principal.uoaSub !== identity.subject || organization.externalOrgId !== identity.organizationId
      || team.externalOrgId !== identity.organizationId || team.externalTeamId !== identity.teamId) {
      return { status: 'denied', interactionRequired: true }
    }
    const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
    if (!settings) return { status: 'unavailable' }
    const originalResolver = deps.assuranceResolver ?? settings.assuranceResolver
    const resolver = source && originalResolver
      ? ((value: Parameters<UoaAssuranceResolver>[0]) => originalResolver(value, source.custody)) : originalResolver
    const readDeps = source ? { ...deps, assuranceResolver: resolver } : deps
    try {
      await resolveUoaAssuranceReference({ ...identity, tokenVersion: identity.tokenVersion,
        clientDomain: settings.sourceDomain }, resolver)
    } catch (error) {
      if (error instanceof UoaOrgRequestRejectedError) return { status: 'denied', interactionRequired: true }
      if (error instanceof UoaOrgRequestUnavailableError) return { status: 'unavailable' }
      throw error
    }
    // A page's source adapter translates only its selected team. Keep that
    // scoped result apart from admission's complete organisation team set.
    const admissionKey = scopeKey(scope)
    const key = admissionKey + (source ? ':read' : '')
    const cached = [decisions.allowed.get(key), source ? decisions.allowed.get(admissionKey) : undefined]
      .find(entry => entry && entry.deadline > clock())
    if (!options.fresh && cached && cached.deadline > clock()) {
      shareUoaOrgMeRequestScope(cached.readScope, options.uoaReadScope, cached.deadline)
      return copyAllowed({ ...cached.result, recheckBy: new Date(cached.deadline) })
    }
    decisions.allowed.delete(key)
    const joined = decisions.inFlight.get(key) ?? (source ? decisions.inFlight.get(admissionKey) : undefined)
    if (!options.fresh && joined) {
      const result = await timeSharedUoaRead(joined.read)
      if (result.status === 'allowed') {
        shareUoaOrgMeRequestScope(joined.readScope, options.uoaReadScope, result.recheckBy?.getTime())
      }
      return result.status === 'allowed' ? copyAllowed(result) : result
    }
    // A fresh preparation supersedes the older read for future reuse, even if it finishes first.
    if (joined) joined.invalidated = true
    const readScope = createUoaOrgMeRequestScope()
    const read = async (): Promise<HumanAuthorityDecision> => {
      const startedAt = clock()
      // Both questions are independent reads of the same proof; asking them together halves a miss.
      const [assurance, live] = await Promise.all([
        validateUoaAssurance(settings, identity, readDeps),
        resolveLiveEntitlementDecision(source?.db ?? prisma, { ...scope, uoaReadScope: readScope },
          { ...readDeps, settings }),
      ])
      if (assurance.status !== 'allowed') return assurance
      if (live.status !== 'allowed') return live.status === 'unavailable'
        ? live : { status: 'denied', interactionRequired: true }
      if (live.entitlements.kind !== 'uoa' || !live.entitlements.teamIds.includes(scope.teamId)
        || !['owner', 'admin', 'member'].includes(live.entitlements.organizationRole)
        || !['owner', 'admin', 'member'].includes(live.entitlements.teamRoles[identity.teamId] ?? '')) {
        return { status: 'denied', interactionRequired: true }
      }
      const recheckBy = new Date(Math.min(assurance.recheckBy.getTime(),
        assurance.expiresAt.getTime(), startedAt + 60_000))
      if (recheckBy.getTime() <= clock()) return { status: 'unavailable' }
      // The remote read can race a locally consumed revocation; custody wins.
      try {
        await resolveUoaAssuranceReference({ ...identity, tokenVersion: identity.tokenVersion!,
          clientDomain: settings.sourceDomain }, resolver)
      } catch (error) {
        if (error instanceof UoaOrgRequestRejectedError) return { status: 'denied', interactionRequired: true }
        if (error instanceof UoaOrgRequestUnavailableError) return { status: 'unavailable' }
        throw error
      }
      shareUoaOrgMeRequestScope(readScope, readScope, recheckBy.getTime())
      const result: Allowed = { ...live, recheckBy }
      if (!pending.invalidated) {
        if (decisions.allowed.size >= 256) decisions.allowed.delete(decisions.allowed.keys().next().value!)
        decisions.allowed.set(key, { result: copyAllowed(result), deadline: recheckBy.getTime(),
          externalOrgId: identity.organizationId, readScope })
      }
      return copyAllowed(result)
    }
    // `read` touches `pending` only after its first await, once this binding exists.
    const pending: Pending = { externalOrgId: identity.organizationId, invalidated: false, readScope,
      read: read().finally(() => { if (decisions.inFlight.get(key) === pending) decisions.inFlight.delete(key) }) }
    decisions.inFlight.set(key, pending)
    const result = await pending.read
    if (result.status === 'allowed') {
      shareUoaOrgMeRequestScope(readScope, options.uoaReadScope, result.recheckBy?.getTime())
    }
    return result.status === 'allowed' ? copyAllowed(result) : result
  }
  const admission = check as HumanAuthorityAdmission
  admission.readMany = async (scopes, options = {}) => {
    const before = await readHumanAuthoritySources(prisma, scopes)
    const decisions: HumanAuthorityDecision[] = scopes.map(() => ({ status: 'denied', interactionRequired: true }))
    const pending = new Map<number, Promise<HumanAuthorityDecision>>()
    const run = (index: number) => {
      if (!Number.isInteger(index) || index < 0 || index >= scopes.length) throw new Error('INVALID_HUMAN_READ_INDEX')
      const existing = pending.get(index)
      if (existing) return existing
      const read = check(scopes[index]!, {}, before[index])
        .then(decision => { decisions[index] = decision; return decision })
      pending.set(index, read)
      return read
    }
    const alternatives = options.alternatives ?? []
    const optional = new Set(alternatives.flatMap(group => [...group]))
    const required = new Set([...scopes.keys()].filter(index => !optional.has(index)).concat(options.required ?? []))
    await Promise.all([
      ...[...required].map(run),
      ...alternatives.map(async group => {
        for (const index of group) if ((await run(index)).status === 'allowed') break
      }),
    ])
    const after = await readHumanAuthoritySources(prisma, scopes)
    return decisions.map((decision, index) => {
      if (before[index]?.binding !== after[index]?.binding) return { status: 'denied', interactionRequired: true }
      if (after[index]?.credentialExpiresAt && after[index]!.credentialExpiresAt!.getTime() <= clock()) {
        return { status: 'denied', interactionRequired: true }
      }
      if (decision.status === 'allowed' && decision.recheckBy && decision.recheckBy.getTime() <= clock()) {
        return { status: 'unavailable' }
      }
      return decision
    })
  }
  admission.prepare = async (scope, options) => {
    let decision = await check(scope, options)
    if (options?.minRemainingMs && decision.status === 'allowed' && decision.recheckBy
      && decision.recheckBy.getTime() - clock() < options.minRemainingMs) {
      decision = await check(scope, { ...options, fresh: true })
    }
    if (decision.status !== 'allowed') return { decision }
    const receipt = Object.freeze(Object.create(null)) as HumanAuthorityReceipt
    receipts.set(receipt, { key: scopeKey(scope), result: copyAllowed(decision),
      deadline: decision.recheckBy?.getTime() ?? null })
    return { decision, receipt }
  }
  admission.consume = async (db, scope, receipt) => {
    const prepared = receipts.get(receipt)
    if (!prepared || prepared.key !== scopeKey(scope)
      || (prepared.deadline !== null && prepared.deadline <= clock())) return { status: 'expired' }
    const [organization, principal, team] = await Promise.all([
      db.organization.findUnique({ where: { id: scope.organizationId }, select: { externalOrgId: true } }),
      db.user.findUnique({ where: { id: scope.userId }, select: { uoaSub: true } }),
      db.team.findFirst({ where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
        select: { externalOrgId: true, externalTeamId: true, systemManaged: true } }),
    ])
    if (!organization || !principal || !team || team.systemManaged) return { status: 'denied', interactionRequired: false }
    if (prepared.result.entitlements.kind === 'local') {
      if (organization.externalOrgId || principal.uoaSub !== null || scope.uoaIdentity
        || team.externalOrgId || team.externalTeamId) return { status: 'denied', interactionRequired: false }
      const local = await resolveLiveEntitlementDecision(db, scope, deps)
      return local.status === 'allowed' ? { ...local, recheckBy: null }
        : local.status === 'unavailable' ? local : { status: 'denied', interactionRequired: false }
    }
    const identity = scope.uoaIdentity
    if (!identity?.assuranceCredentialId || identity.tokenVersion === null
      || principal.uoaSub !== identity.subject || organization.externalOrgId !== identity.organizationId
      || team.externalOrgId !== identity.organizationId || team.externalTeamId !== identity.teamId) {
      return { status: 'denied', interactionRequired: true }
    }
    const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
    if (!settings) return { status: 'unavailable' }
    const rows = await db.$queryRaw<LockedCustody[]>(Prisma.sql`
      SELECT id, subject, organization_id AS "organizationId", team_id AS "teamId",
        token_version AS "tokenVersion", client_domain AS "clientDomain",
        revoked_at AS "revokedAt", expires_at AS "expiresAt"
      FROM uoa_assurance_credentials WHERE id = ${identity.assuranceCredentialId}::uuid FOR SHARE
    `)
    const custody = rows[0]
    if (!custody || custody.id !== identity.assuranceCredentialId
      || custody.subject !== identity.subject || custody.organizationId !== identity.organizationId
      || custody.teamId !== identity.teamId || custody.tokenVersion !== identity.tokenVersion
      || custody.clientDomain !== settings.sourceDomain || custody.revokedAt
      || custody.expiresAt.getTime() <= clock()) {
      return { status: 'denied', interactionRequired: true }
    }
    try {
      await resolveUoaAssuranceReference({ ...identity, tokenVersion: identity.tokenVersion,
        clientDomain: settings.sourceDomain }, deps.assuranceResolver ?? settings.assuranceResolver, db)
    } catch (error) {
      if (error instanceof UoaOrgRequestRejectedError) return { status: 'denied', interactionRequired: true }
      if (error instanceof UoaOrgRequestUnavailableError) return { status: 'unavailable' }
      throw error
    }
    if (prepared.deadline === null || prepared.deadline <= clock()) return { status: 'expired' }
    return copyAllowed({ ...prepared.result, recheckBy: new Date(prepared.deadline) })
  }
  Object.defineProperty(admission, 'assuranceResolver', {
    value: deps.assuranceResolver ?? deps.settings?.assuranceResolver,
    writable: false, configurable: false, enumerable: false,
  })
  return admission
}
