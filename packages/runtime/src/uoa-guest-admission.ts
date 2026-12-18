import { loadUoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { assuranceReportedByOrgMe, UOA_DECISION_MAX_AGE_MS, validateUoaAssurance } from './uoa-assurance-validation.js'
import { checkUoaCustody } from './uoa-assurance-custody.js'
import { isAgentGrantReference } from './uoa-agent-grant.js'
import type { ResolveLiveEntitlementsDeps } from './uoa-live-entitlements.js'
import { registerUoaLiveCache } from './uoa-live-cache.js'
import { seedUoaOrgMeRequestScope, type UoaOrgMeRequestScope } from './uoa-org-me.js'
import { resolveGuestEntitlementDecision, type UoaGuestEntitlements } from './uoa-guest-standing.js'
import type { HumanAuthorityAdmissionDb, HumanAuthorityScope } from './uoa-human-admission.js'

export type GuestAuthorityDecision =
  | { status: 'allowed'; entitlements: UoaGuestEntitlements; recheckBy: Date }
  | { status: 'denied'; interactionRequired: boolean }
  | { status: 'unavailable' }

export type GuestAuthorityOptions = {
  /** Ask UOA again even inside a held decision's deadline: every write. */
  fresh?: boolean
  /** The admitted request's scope, so its handler reuses this admission's `/org/me` answer. */
  uoaReadScope?: UoaOrgMeRequestScope
}

export type GuestAuthorityAdmission = (
  scope: HumanAuthorityScope, options?: GuestAuthorityOptions,
) => Promise<GuestAuthorityDecision>

type Allowed = Extract<GuestAuthorityDecision, { status: 'allowed' }>
type Held = { result: Allowed; deadline: number; externalOrgId: string; orgMe: unknown }

const copyAllowed = (value: Allowed): Allowed => ({
  status: 'allowed',
  recheckBy: new Date(value.recheckBy.getTime()),
  entitlements: { ...value.entitlements, standing: { ...value.entitlements.standing } },
})

const MAX_HELD = 256

/**
 * Admits a guest of one team (docs/plans/2026-12-17-project-guests): the same
 * session, custody and assurance proof a member's admission needs
 * (`createUoaHumanAdmission`), with UOA's live guest standing in that exact team
 * in place of membership. It is a separate function so that no member path can
 * return a guest decision: a caller asks for a guest on purpose or never gets one.
 *
 * A held decision lives at most until UOA's own `recheck_by` (thirty minutes)
 * and a UOA change signal drops it in every process, as for members.
 */
export const createUoaGuestAdmission = (
  prisma: HumanAuthorityAdmissionDb, deps: ResolveLiveEntitlementsDeps = {}, clock: () => number = Date.now,
): GuestAuthorityAdmission => {
  const held = new Map<string, Held>()
  // A read that started before a change signal must not put the old answer back.
  const generations = new Map<string, number>()
  let generationAll = 0
  const generationOf = (externalOrgId: string): string => `${generationAll}:${generations.get(externalOrgId) ?? 0}`
  const cache = {
    invalidateOrganization(externalOrgId: string) {
      generations.set(externalOrgId, (generations.get(externalOrgId) ?? 0) + 1)
      for (const [key, entry] of held) if (entry.externalOrgId === externalOrgId) held.delete(key)
    },
    invalidateAll() {
      generationAll += 1
      held.clear()
    },
  }
  registerUoaLiveCache(cache)
  const scopeKey = (scope: HumanAuthorityScope) => JSON.stringify([scope.organizationId, scope.teamId, scope.userId,
    scope.uoaIdentity?.subject, scope.uoaIdentity?.organizationId, scope.uoaIdentity?.teamId,
    scope.uoaIdentity?.tokenVersion, scope.uoaIdentity?.assuranceCredentialId])

  return async (scope, options = {}) => {
    const [organization, principal, team] = await Promise.all([
      prisma.organization.findUnique({ where: { id: scope.organizationId }, select: { externalOrgId: true } }),
      prisma.user.findUnique({ where: { id: scope.userId }, select: { uoaSub: true } }),
      prisma.team.findFirst({ where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
        select: { externalOrgId: true, externalTeamId: true, systemManaged: true } }),
    ])
    // A local install has no guests; only UOA can say someone is one.
    if (!organization?.externalOrgId || !principal || !team || team.systemManaged) {
      return { status: 'denied', interactionRequired: false }
    }
    const identity = scope.uoaIdentity
    if (!identity?.assuranceCredentialId || identity.tokenVersion === null
      || principal.uoaSub !== identity.subject || organization.externalOrgId !== identity.organizationId
      || team.externalOrgId !== identity.organizationId || team.externalTeamId !== identity.teamId) {
      return { status: 'denied', interactionRequired: true }
    }
    const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
    if (!settings) return { status: 'unavailable' }
    const resolver = deps.assuranceResolver ?? settings.assuranceResolver
    const custodyScope = { ...identity, tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain }
    const custody = await checkUoaCustody(custodyScope, resolver)
    if (!custody.ok) return custody.decision
    // A connected program acts with a member's grant; a guest has none to lend.
    if (custody.reference && isAgentGrantReference(custody.reference)) {
      return { status: 'denied', interactionRequired: true }
    }
    const key = scopeKey(scope)
    const shareAnswer = (orgMe: unknown): void => {
      if (!options.uoaReadScope || orgMe === undefined) return
      seedUoaOrgMeRequestScope(options.uoaReadScope, settings, { ...identity, tokenVersion: identity.tokenVersion! },
        { fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost, assuranceResolver: resolver }, orgMe)
    }
    const cached = held.get(key)
    if (!options.fresh && cached && cached.deadline > clock()) {
      shareAnswer(cached.orgMe)
      return copyAllowed({ ...cached.result, recheckBy: new Date(cached.deadline) })
    }
    held.delete(key)

    const startedAt = clock()
    const generation = generationOf(identity.organizationId)
    let orgMe: unknown
    const live = await resolveGuestEntitlementDecision(prisma, {
      ...scope,
      uoaIdentity: identity,
      uoaReadScope: options.uoaReadScope,
      prefetched: { organization, principal },
    }, { ...deps, settings }, (payload) => { orgMe = payload })
    if (live.status === 'unavailable') return live
    if (live.status !== 'allowed' || live.entitlements.teamId !== scope.teamId) {
      return { status: 'denied', interactionRequired: true }
    }
    const assurance = assuranceReportedByOrgMe(orgMe, identity) ?? await validateUoaAssurance(settings, identity, deps)
    if (assurance.status !== 'allowed') return assurance
    const recheckBy = new Date(Math.min(assurance.recheckBy.getTime(),
      assurance.expiresAt.getTime(), startedAt + UOA_DECISION_MAX_AGE_MS))
    if (recheckBy.getTime() <= clock()) return { status: 'unavailable' }
    // The remote read can race a locally consumed revocation; custody wins.
    const recheck = await checkUoaCustody(custodyScope, resolver)
    if (!recheck.ok) return recheck.decision
    const result: Allowed = { status: 'allowed', entitlements: live.entitlements, recheckBy }
    if (generation === generationOf(identity.organizationId)) {
      if (held.size >= MAX_HELD) held.delete(held.keys().next().value!)
      held.set(key, { result: copyAllowed(result), deadline: recheckBy.getTime(),
        externalOrgId: identity.organizationId, orgMe })
    }
    return copyAllowed(result)
  }
}
