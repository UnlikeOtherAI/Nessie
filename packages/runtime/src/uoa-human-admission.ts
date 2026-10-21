import { Prisma, type PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { loadUoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { validateUoaAssurance } from './uoa-assurance-validation.js'
import { resolveUoaAssuranceReference, type UoaAssuranceResolver } from './uoa-assurance-custody.js'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from './uoa-org-request.js'
import { resolveLiveEntitlementDecision, type LiveEntitlements,
  type ResolveLiveEntitlementsDeps, type UoaLiveEntitlementsPrisma } from './uoa-live-entitlements.js'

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
export type HumanAuthorityPrepareOptions = { fresh?: boolean }
export type HumanAuthorityAdmission = {
  readonly assuranceResolver?: UoaAssuranceResolver
  (scope: HumanAuthorityScope): Promise<HumanAuthorityDecision>
  prepare(scope: HumanAuthorityScope, options?: HumanAuthorityPrepareOptions): Promise<PreparedHumanAuthorityAdmission>
  consume(prisma: HumanAuthorityAdmissionDb, scope: HumanAuthorityScope, receipt: HumanAuthorityReceipt):
    Promise<HumanAuthorityDecision | { status: 'expired' }>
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
 * Cached deadlines are absolute UOA deadlines; hops never move them forward.
 */
export const createUoaHumanAdmission = (
  prisma: HumanAuthorityAdmissionDb, deps: ResolveLiveEntitlementsDeps = {}, clock: () => number = Date.now,
): HumanAuthorityAdmission => {
  const allowed = new Map<string, { result: Allowed; deadline: number }>()
  const inFlight = new Map<string, Promise<HumanAuthorityDecision>>()
  const receipts = new WeakMap<HumanAuthorityReceipt, { key: string; result: Allowed; deadline: number | null }>()
  const scopeKey = (scope: HumanAuthorityScope) => JSON.stringify([scope.organizationId, scope.teamId, scope.userId,
    scope.uoaIdentity?.subject, scope.uoaIdentity?.organizationId, scope.uoaIdentity?.teamId,
    scope.uoaIdentity?.tokenVersion, scope.uoaIdentity?.assuranceCredentialId])
  const check = async (scope: HumanAuthorityScope, options: HumanAuthorityPrepareOptions = {}):
    Promise<HumanAuthorityDecision> => {
    const [organization, principal, team] = await Promise.all([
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
      const local = await resolveLiveEntitlementDecision(prisma, scope, deps)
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
    const resolver = deps.assuranceResolver ?? settings.assuranceResolver
    try {
      await resolveUoaAssuranceReference({ ...identity, tokenVersion: identity.tokenVersion,
        clientDomain: settings.sourceDomain }, resolver)
    } catch (error) {
      if (error instanceof UoaOrgRequestRejectedError) return { status: 'denied', interactionRequired: true }
      if (error instanceof UoaOrgRequestUnavailableError) return { status: 'unavailable' }
      throw error
    }
    const key = scopeKey(scope)
    const cached = allowed.get(key)
    if (!options.fresh && cached && cached.deadline > clock()) {
      return copyAllowed({ ...cached.result, recheckBy: new Date(cached.deadline) })
    }
    allowed.delete(key)
    const pending = inFlight.get(key)
    if (pending) {
      const result = await pending
      return result.status === 'allowed' ? copyAllowed(result) : result
    }
    const read = (async (): Promise<HumanAuthorityDecision> => {
      const startedAt = clock()
      const assurance = await validateUoaAssurance(settings, identity, deps)
      if (assurance.status !== 'allowed') return assurance
      const live = await resolveLiveEntitlementDecision(prisma, scope, { ...deps, settings })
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
      const result: Allowed = { ...live, recheckBy }
      if (allowed.size >= 256) allowed.delete(allowed.keys().next().value!)
      allowed.set(key, { result: copyAllowed(result), deadline: recheckBy.getTime() })
      return copyAllowed(result)
    })().finally(() => { inFlight.delete(key) })
    inFlight.set(key, read)
    const result = await read
    return result.status === 'allowed' ? copyAllowed(result) : result
  }
  const admission = check as HumanAuthorityAdmission
  admission.prepare = async (scope, options) => {
    const decision = await check(scope, options)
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
