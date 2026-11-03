import { Prisma, type PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { loadUoaDelegatedIdentitySettings, type UoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { validateUoaAssurance } from './uoa-assurance-validation.js'
import { resolveUoaAssuranceReference, type UoaAssuranceResolver } from './uoa-assurance-custody.js'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from './uoa-org-request.js'
import { adoptUoaOrgMeRead, type UoaOrgMeRequestScope } from './uoa-org-me.js'
import { resolveLiveEntitlementDecision, resolveLiveEntitlementRead, type LiveEntitlements,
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
/** Seeds a live request read scope with the `/org/me` answer an allowed decision came from, while the
 * decision is inside its deadline. False once the deadline has passed; the scope then reads for itself. */
export type HumanAuthorityOrgMeAdoption = (requestScope: UoaOrgMeRequestScope) => boolean
export type PreparedHumanAuthorityAdmission = { decision: HumanAuthorityDecision; receipt?: HumanAuthorityReceipt
  adoptOrgMe?: HumanAuthorityOrgMeAdoption }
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
/** The exact `/org/me` answer a bounded UOA decision was derived from, kept only beside that decision. */
type OrgMeRead = { payload: unknown; settings: UoaDelegatedIdentitySettings }
type Checked = { decision: HumanAuthorityDecision; read?: OrgMeRead }
type LockedCustody = { id: string; subject: string; organizationId: string; teamId: string; tokenVersion: number;
  clientDomain: string | null; revokedAt: Date | null; expiresAt: Date }


/** App-owned bounded decisions. Every use still checks exact local custody and stable references.
 * Cached deadlines are absolute UOA deadlines; hops never move them forward. Each allowed UOA decision keeps
 * the `/org/me` answer it came from, which the admitted request may adopt until the same deadline.
 */
export const createUoaHumanAdmission = (
  prisma: HumanAuthorityAdmissionDb, deps: ResolveLiveEntitlementsDeps = {}, clock: () => number = Date.now,
): HumanAuthorityAdmission => {
  const allowed = new Map<string, { result: Allowed; deadline: number; read?: OrgMeRead }>()
  const inFlight = new Map<string, Promise<Checked>>()
  const receipts = new WeakMap<HumanAuthorityReceipt, { key: string; result: Allowed; deadline: number | null }>()
  const scopeKey = (scope: HumanAuthorityScope) => JSON.stringify([scope.organizationId, scope.teamId, scope.userId,
    scope.uoaIdentity?.subject, scope.uoaIdentity?.organizationId, scope.uoaIdentity?.teamId,
    scope.uoaIdentity?.tokenVersion, scope.uoaIdentity?.assuranceCredentialId])
  const copyChecked = (checked: Checked): Checked => checked.decision.status === 'allowed'
    ? { ...checked, decision: copyAllowed(checked.decision) } : checked
  const check = async (scope: HumanAuthorityScope, options: HumanAuthorityPrepareOptions = {}):
    Promise<Checked> => {
    const [organization, principal, team] = await Promise.all([
      prisma.organization.findUnique({ where: { id: scope.organizationId }, select: { externalOrgId: true } }),
      prisma.user.findUnique({ where: { id: scope.userId }, select: { uoaSub: true } }),
      prisma.team.findFirst({ where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
        select: { externalOrgId: true, externalTeamId: true, systemManaged: true } }),
    ])
    const denied = (interactionRequired: boolean): Checked => ({ decision: { status: 'denied', interactionRequired } })
    const unavailable: Checked = { decision: { status: 'unavailable' } }
    if (!organization || !principal || !team || team.systemManaged) return denied(false)
    const identity = scope.uoaIdentity
    if (!organization.externalOrgId) {
      if (principal.uoaSub !== null || identity || team.externalOrgId || team.externalTeamId) return denied(false)
      const local = await resolveLiveEntitlementDecision(prisma, scope, deps)
      return local.status === 'allowed' ? { decision: { ...local, recheckBy: null } }
        : local.status === 'unavailable' ? unavailable : denied(false)
    }
    if (!identity?.assuranceCredentialId || identity.tokenVersion === null
      || principal.uoaSub !== identity.subject || organization.externalOrgId !== identity.organizationId
      || team.externalOrgId !== identity.organizationId || team.externalTeamId !== identity.teamId) {
      return denied(true)
    }
    const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
    if (!settings) return unavailable
    const resolver = deps.assuranceResolver ?? settings.assuranceResolver
    const custodyRefusal = async (): Promise<Checked | null> => {
      try {
        await resolveUoaAssuranceReference({ ...identity, tokenVersion: identity.tokenVersion!,
          clientDomain: settings.sourceDomain }, resolver)
        return null
      } catch (error) {
        if (error instanceof UoaOrgRequestRejectedError) return denied(true)
        if (error instanceof UoaOrgRequestUnavailableError) return unavailable
        throw error
      }
    }
    const refused = await custodyRefusal()
    if (refused) return refused
    const key = scopeKey(scope)
    const cached = allowed.get(key)
    if (!options.fresh && cached && cached.deadline > clock()) {
      return { decision: copyAllowed({ ...cached.result, recheckBy: new Date(cached.deadline) }),
        ...(cached.read ? { read: cached.read } : {}) }
    }
    allowed.delete(key)
    const pending = inFlight.get(key)
    if (pending) return copyChecked(await pending)
    const read = (async (): Promise<Checked> => {
      const startedAt = clock()
      const assurance = await validateUoaAssurance(settings, identity, deps, clock)
      if (assurance.status !== 'allowed') return { decision: assurance }
      const live = await resolveLiveEntitlementRead(prisma, scope, { ...deps, settings })
      if (live.decision.status !== 'allowed') return live.decision.status === 'unavailable' ? unavailable : denied(true)
      const entitlements = live.decision.entitlements
      if (entitlements.kind !== 'uoa' || !entitlements.teamIds.includes(scope.teamId)
        || !['owner', 'admin', 'member'].includes(entitlements.organizationRole)
        || !['owner', 'admin', 'member'].includes(entitlements.teamRoles[identity.teamId] ?? '')) {
        return denied(true)
      }
      const recheckBy = new Date(Math.min(assurance.recheckBy.getTime(),
        assurance.expiresAt.getTime(), startedAt + 60_000))
      if (recheckBy.getTime() <= clock()) return unavailable
      // The remote read can race a locally consumed revocation; custody wins.
      const revoked = await custodyRefusal()
      if (revoked) return revoked
      const result: Allowed = { ...live.decision, recheckBy }
      const orgMe = live.payload === undefined ? undefined : { payload: live.payload, settings }
      if (allowed.size >= 256) allowed.delete(allowed.keys().next().value!)
      allowed.set(key, { result: copyAllowed(result), deadline: recheckBy.getTime(),
        ...(orgMe ? { read: orgMe } : {}) })
      return { decision: copyAllowed(result), ...(orgMe ? { read: orgMe } : {}) }
    })().finally(() => { inFlight.delete(key) })
    inFlight.set(key, read)
    return copyChecked(await read)
  }
  /** The admitted request may adopt the answer only for this exact identity, and only before the deadline. */
  const adoption = (scope: HumanAuthorityScope, read: OrgMeRead, deadline: number | null):
    HumanAuthorityOrgMeAdoption | undefined => {
    const identity = scope.uoaIdentity
    if (!identity || identity.tokenVersion === null || deadline === null) return undefined
    const assertionIdentity = { subject: identity.subject, organizationId: identity.organizationId,
      teamId: identity.teamId, tokenVersion: identity.tokenVersion,
      assuranceCredentialId: identity.assuranceCredentialId }
    return (requestScope) => {
      if (deadline <= clock()) return false
      adoptUoaOrgMeRead(requestScope, read.settings, assertionIdentity, { fetchImpl: deps.fetchImpl,
        resolveHost: deps.resolveHost, assuranceResolver: deps.assuranceResolver }, read.payload)
      return true
    }
  }
  const admission = (async (scope: HumanAuthorityScope) => (await check(scope)).decision) as HumanAuthorityAdmission
  admission.prepare = async (scope, options) => {
    const { decision, read } = await check(scope, options)
    if (decision.status !== 'allowed') return { decision }
    const receipt = Object.freeze(Object.create(null)) as HumanAuthorityReceipt
    const deadline = decision.recheckBy?.getTime() ?? null
    receipts.set(receipt, { key: scopeKey(scope), result: copyAllowed(decision), deadline })
    const adoptOrgMe = read ? adoption(scope, read, deadline) : undefined
    return { decision, receipt, ...(adoptOrgMe ? { adoptOrgMe } : {}) }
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
