import { AGENT_GRANT_REFERENCE_PREFIX, isAgentGrantReference, renewUoaAgentGrant } from './uoa-agent-grant.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { isUoaGuestRole, type UoaSessionIdentity } from '@nessie/schemas'
import { loadUoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { assuranceReportedByOrgMe, UOA_DECISION_MAX_AGE_MS, validateUoaAssurance } from './uoa-assurance-validation.js'
import { checkUoaCustody, type UoaAssuranceResolver } from './uoa-assurance-custody.js'
import { isUoaAuthorizationUnavailableRejection, UoaOrgRequestRejectedError } from './uoa-org-request.js'
import { resolveLiveEntitlementDecision, type LiveEntitlements,
  type ResolveLiveEntitlementsDeps, type UoaLiveEntitlementsPrisma } from './uoa-live-entitlements.js'
import { registerUoaLiveCache } from './uoa-live-cache.js'
import { seedUoaOrgMeRequestScope, type UoaOrgMeRequestScope } from './uoa-org-me.js'
import { resolveUoaPersonStandIn, uoaPersonStandInStore, type UoaPersonStandInScope } from './uoa-person-stand-in.js'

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
export type HumanAuthorityPrefetched = {
  organization: { externalOrgId: string | null } | null
  principal: { uoaSub: string | null } | null
  team: { externalOrgId: string | null; externalTeamId: string | null; systemManaged: boolean } | null
  localActiveMember?: boolean
}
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
  /** Same-request rows already loaded during request admission; never used by `consume()`. */
  prefetched?: HumanAuthorityPrefetched
}
export type HumanAuthorityAdmission = {
  readonly assuranceResolver?: UoaAssuranceResolver
  (scope: HumanAuthorityScope): Promise<HumanAuthorityDecision>
  prepare(scope: HumanAuthorityScope, options?: HumanAuthorityPrepareOptions): Promise<PreparedHumanAuthorityAdmission>
  consume(prisma: HumanAuthorityAdmissionDb, scope: HumanAuthorityScope, receipt: HumanAuthorityReceipt):
    Promise<HumanAuthorityDecision | { status: 'expired' }>
  /**
   * The live custody that stands for a saved owner or author proof once that proof lapsed
   * (`resolveUoaPersonStandIn`). Absent on a narrow test double, which keeps the saved proof.
   */
  readonly personStandIn?: (scope: UoaPersonStandInScope) => Promise<UoaSessionIdentity>
}

export type HumanAuthorityAdmissionDb = UoaLiveEntitlementsPrisma & Pick<PrismaClient, 'team' | 'uoaAssuranceCredential' | '$queryRaw'>
type Allowed = Extract<HumanAuthorityDecision, { status: 'allowed' }>
const copyAllowed = (value: Allowed): Allowed => ({ status: 'allowed',
  recheckBy: value.recheckBy ? new Date(value.recheckBy.getTime()) : null,
  entitlements: value.entitlements.kind === 'uoa' ? { ...value.entitlements,
    teamIds: [...value.entitlements.teamIds], teamRoles: { ...value.entitlements.teamRoles },
    ...(value.entitlements.guestStandings ? { guestStandings: { ...value.entitlements.guestStandings } } : {}) }
    : { ...value.entitlements },
})
/** Roles that enter a team: `guest` is there only once its memberships are set up (`setUpGuestTeams`). */
const ADMITTED_ROLES: readonly string[] = ['owner', 'admin', 'member', 'guest']

/**
 * Whether a held guest decision still stands. Ending a guest's access here
 * takes effect at once, before UOA is asked and whatever a held decision says.
 */
const guestStillSetUp = async (
  db: Pick<HumanAuthorityAdmissionDb, 'team'>, scope: HumanAuthorityScope, held: Allowed,
): Promise<boolean> => {
  const externalTeamId = scope.uoaIdentity?.teamId
  if (held.entitlements.kind !== 'uoa' || !externalTeamId
    || !isUoaGuestRole(held.entitlements.teamRoles[externalTeamId])) return true
  const standingId = held.entitlements.guestStandings?.[externalTeamId]
  return Boolean(standingId && await db.team.count({ where: { id: scope.teamId,
    guestSetups: { some: { userId: scope.userId, standingId } } } }) > 0)
}

type LockedCustody = { kind: string; allTeams: boolean; id: string; subject: string;
  organizationId: string; teamId: string; tokenVersion: number; clientDomain: string | null;
  revokedAt: Date | null; expiresAt: Date }

type ConsumeLocalFactsRow = {
  org_found: boolean
  org_external_id: string | null
  user_found: boolean
  user_uoa_sub: string | null
  team_found: boolean
  team_external_org_id: string | null
  team_external_team_id: string | null
  team_system_managed: boolean | null
  local_member_active: boolean
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const canUseSingleSqlConsume = (db: HumanAuthorityAdmissionDb, scope: HumanAuthorityScope): boolean =>
  typeof db.$queryRaw === 'function'
  && typeof (db as { $executeRawUnsafe?: unknown }).$executeRawUnsafe === 'function'
  && UUID_PATTERN.test(scope.organizationId)
  && UUID_PATTERN.test(scope.userId)
  && UUID_PATTERN.test(scope.teamId)

const loadConsumeScopeFacts = async (
  db: HumanAuthorityAdmissionDb,
  scope: HumanAuthorityScope,
  isLocalReceipt: boolean,
): Promise<{
  organization: { externalOrgId: string | null } | null
  principal: { uoaSub: string | null } | null
  team: { externalOrgId: string | null; externalTeamId: string | null; systemManaged: boolean } | null
  localMembership: boolean
}> => {
  if (canUseSingleSqlConsume(db, scope)) {
    const rows = await db.$queryRaw<ConsumeLocalFactsRow[]>(Prisma.sql`
      SELECT
        (o.id IS NOT NULL) AS org_found,
        o.external_org_id AS org_external_id,
        (u.id IS NOT NULL) AS user_found,
        u.uoa_sub AS user_uoa_sub,
        (t.id IS NOT NULL) AS team_found,
        t.external_org_id AS team_external_org_id,
        t.external_team_id AS team_external_team_id,
        t.system_managed AS team_system_managed,
        ${isLocalReceipt
          ? Prisma.sql`EXISTS (
              SELECT 1 FROM organization_members om
              WHERE om.organization_id = ${scope.organizationId}::uuid
                AND om.user_id = ${scope.userId}::uuid
                AND om.deactivated_at IS NULL
            )`
          : Prisma.sql`false`} AS local_member_active
      FROM (SELECT 1) AS _probe
      LEFT JOIN organizations o ON o.id = ${scope.organizationId}::uuid
      LEFT JOIN users u ON u.id = ${scope.userId}::uuid
      LEFT JOIN teams t ON t.id = ${scope.teamId}::uuid
        AND EXISTS (
          SELECT 1 FROM projects p
          WHERE p.id = t.project_id AND p.organization_id = ${scope.organizationId}::uuid
        )
    `)
    const row = rows[0]
    if (row && typeof row.org_found === 'boolean') {
      return {
        organization: row.org_found ? { externalOrgId: row.org_external_id } : null,
        principal: row.user_found ? { uoaSub: row.user_uoa_sub } : null,
        team: row.team_found
          ? {
              externalOrgId: row.team_external_org_id,
              externalTeamId: row.team_external_team_id,
              systemManaged: Boolean(row.team_system_managed),
            }
          : null,
        localMembership: Boolean(row.local_member_active),
      }
    }
  }
  const [organization, principal, team, localMembership] = await Promise.all([
    db.organization.findUnique({ where: { id: scope.organizationId }, select: { externalOrgId: true } }),
    db.user.findUnique({ where: { id: scope.userId }, select: { uoaSub: true } }),
    db.team.findFirst({ where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
      select: { externalOrgId: true, externalTeamId: true, systemManaged: true } }),
    isLocalReceipt
      ? db.organizationMember.findFirst({
          where: { deactivatedAt: null, organizationId: scope.organizationId, userId: scope.userId },
          select: { id: true },
        })
      : Promise.resolve(null),
  ])
  return { organization, principal, team, localMembership: Boolean(localMembership) }
}


/** App-owned bounded decisions. Every use still checks exact local custody and stable references.
 * Cached deadlines are absolute UOA deadlines; hops never move them forward. A UOA revocation
 * signal (`invalidateUoaLiveCaches`) drops them and orphans any read already in flight.
 */
export const createUoaHumanAdmission = (
  prisma: HumanAuthorityAdmissionDb, deps: ResolveLiveEntitlementsDeps = {}, clock: () => number = Date.now,
): HumanAuthorityAdmission => {
  type Pending = { read: Promise<HumanAuthorityDecision>; externalOrgId: string; invalidated: boolean }
  const decisions = {
    // `orgMe` is the `/org/me` answer the decision was read from; an admitted read renders from it.
    allowed: new Map<string, { result: Allowed; deadline: number; externalOrgId: string; orgMe?: unknown }>(),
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
  const check = async (scope: HumanAuthorityScope, options: HumanAuthorityPrepareOptions = {}):
    Promise<HumanAuthorityDecision> => {
    const [organization, principal, team] = options.prefetched
      ? [options.prefetched.organization, options.prefetched.principal, options.prefetched.team]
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
      const local = await resolveLiveEntitlementDecision(prisma, {
        ...scope,
        prefetched: {
          organization,
          principal,
          ...(options.prefetched?.localActiveMember !== undefined
            ? { localActiveMember: options.prefetched.localActiveMember }
            : {}),
        },
      }, deps)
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
    const custody = await checkUoaCustody({ ...identity, tokenVersion: identity.tokenVersion,
      clientDomain: settings.sourceDomain }, resolver)
    if (!custody.ok) return custody.decision
    const reference = custody.reference
    const key = scopeKey(scope)
    // A read admitted on a held decision renders from the answer that decision was read from.
    const shareAnswer = (held: { orgMe?: unknown } | undefined): void => {
      if (!options.uoaReadScope || held?.orgMe === undefined) return
      seedUoaOrgMeRequestScope(options.uoaReadScope, settings, { ...identity, tokenVersion: identity.tokenVersion! },
        { fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost, assuranceResolver: resolver }, held.orgMe)
    }
    const cached = decisions.allowed.get(key)
    const programGrant = reference && isAgentGrantReference(reference) ? reference : null
    if (!programGrant && !options.fresh && cached && cached.deadline > clock()
      && await guestStillSetUp(prisma, scope, cached.result)) {
      shareAnswer(cached)
      return copyAllowed({ ...cached.result, recheckBy: new Date(cached.deadline) })
    }
    decisions.allowed.delete(key)
    const joined = decisions.inFlight.get(key)
    if (joined) {
      const result = await joined.read
      if (result.status === 'allowed') shareAnswer(decisions.allowed.get(key))
      return result.status === 'allowed' ? copyAllowed(result) : result
    }
    const read = async (): Promise<HumanAuthorityDecision> => {
      const startedAt = clock()
      // `/org/me` validates the proof its assertion carries inside its own transaction. A UOA that
      // also reports what it validated has answered both questions in one read; one that does
      // not is asked the second question separately.
      let orgMe: unknown
      const live = await resolveLiveEntitlementDecision(prisma, {
        ...scope,
        uoaReadScope: options.uoaReadScope,
        prefetched: { organization, principal },
      }, { ...deps, settings }, (payload) => { orgMe = payload })
      // A read UOA refused or could not answer has decided this admission: nothing is admitted on
      // the proof alone, so a session UOA no longer accepts costs one call, not two.
      if (live.status !== 'allowed') return live.status === 'unavailable'
        ? live : { status: 'denied', interactionRequired: true }
      let expiresAt: Date
      let proofDeadline: Date
      if (programGrant) {
        const proof = await prisma.uoaAssuranceCredential.findUnique({ where: { id: identity.assuranceCredentialId },
          select: { kind: true, allTeams: true, agentGrantRequestId: true, revokedAt: true } })
        if (!proof?.agentGrantRequestId || proof.kind !== 'agent_grant' || proof.revokedAt) {
          return { status: 'denied', interactionRequired: true }
        }
        try {
          const renewed = await renewUoaAgentGrant(settings, { requestId: proof.agentGrantRequestId,
            handle: programGrant.slice(AGENT_GRANT_REFERENCE_PREFIX.length), touch: false,
            ...(proof.allTeams ? { target: identity } : {}) }, deps)
          expiresAt = renewed.expiresAt
          proofDeadline = renewed.expiresAt
        } catch (error) {
          if (error instanceof UoaOrgRequestRejectedError && error.statusCode < 500
            && !isUoaAuthorizationUnavailableRejection(error)) return { status: 'denied', interactionRequired: true }
          return { status: 'unavailable' }
        }
      } else {
        const assurance = assuranceReportedByOrgMe(orgMe, identity)
          ?? await validateUoaAssurance(settings, identity, deps)
        if (assurance.status !== 'allowed') return assurance
        expiresAt = assurance.expiresAt
        proofDeadline = assurance.recheckBy
      }
      if (live.entitlements.kind !== 'uoa' || !live.entitlements.teamIds.includes(scope.teamId)
        || !ADMITTED_ROLES.includes(live.entitlements.organizationRole)
        || !ADMITTED_ROLES.includes(live.entitlements.teamRoles[identity.teamId] ?? '')) {
        return { status: 'denied', interactionRequired: true }
      }
      const recheckBy = new Date(Math.min(proofDeadline.getTime(),
        expiresAt.getTime(), startedAt + UOA_DECISION_MAX_AGE_MS))
      if (recheckBy.getTime() <= clock()) return { status: 'unavailable' }
      // The remote read can race a locally consumed revocation; custody wins.
      const recheck = await checkUoaCustody({ ...identity, tokenVersion: identity.tokenVersion!,
        clientDomain: settings.sourceDomain }, resolver)
      if (!recheck.ok) return recheck.decision
      const result: Allowed = { ...live, recheckBy }
      if (!await guestStillSetUp(prisma, scope, result)) return { status: 'denied', interactionRequired: true }
      if (!pending.invalidated) {
        if (decisions.allowed.size >= 256) decisions.allowed.delete(decisions.allowed.keys().next().value!)
        decisions.allowed.set(key, { result: copyAllowed(result), deadline: recheckBy.getTime(),
          externalOrgId: identity.organizationId, orgMe })
      }
      return copyAllowed(result)
    }
    // `read` touches `pending` only after its first await, once this binding exists.
    const pending: Pending = { externalOrgId: identity.organizationId, invalidated: false,
      read: read().finally(() => { if (decisions.inFlight.get(key) === pending) decisions.inFlight.delete(key) }) }
    decisions.inFlight.set(key, pending)
    const result = await pending.read
    return result.status === 'allowed' ? copyAllowed(result) : result
  }
  const admission = check as HumanAuthorityAdmission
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
    const isLocalReceipt = prepared.result.entitlements.kind === 'local'
    const { organization, principal, team, localMembership } = await loadConsumeScopeFacts(db, scope, isLocalReceipt)
    if (!organization || !principal || !team || team.systemManaged) return { status: 'denied', interactionRequired: false }
    if (isLocalReceipt) {
      if (organization.externalOrgId || principal.uoaSub !== null || scope.uoaIdentity
        || team.externalOrgId || team.externalTeamId) return { status: 'denied', interactionRequired: false }
      const local = await resolveLiveEntitlementDecision(db, {
        ...scope,
        prefetched: {
          organization,
          principal,
          localActiveMember: localMembership,
        },
      }, deps)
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
      SELECT id, subject, kind, all_teams AS "allTeams", organization_id AS "organizationId", team_id AS "teamId",
        token_version AS "tokenVersion", client_domain AS "clientDomain",
        revoked_at AS "revokedAt", expires_at AS "expiresAt"
      FROM uoa_assurance_credentials WHERE id = ${identity.assuranceCredentialId}::uuid FOR SHARE
    `)
    const custody = rows[0]
    if (!custody || custody.id !== identity.assuranceCredentialId
      || custody.subject !== identity.subject || custody.tokenVersion !== identity.tokenVersion
      || (!(custody.kind === 'agent_grant' && custody.allTeams)
        && (custody.organizationId !== identity.organizationId || custody.teamId !== identity.teamId))
      || custody.clientDomain !== settings.sourceDomain || custody.revokedAt
      || custody.expiresAt.getTime() <= clock()) {
      return { status: 'denied', interactionRequired: true }
    }
    const held = await checkUoaCustody({ ...identity, tokenVersion: identity.tokenVersion,
      clientDomain: settings.sourceDomain }, deps.assuranceResolver ?? settings.assuranceResolver, db)
    if (!held.ok) return held.decision
    if (!await guestStillSetUp(db, scope, prepared.result)) return { status: 'denied', interactionRequired: true }
    if (prepared.deadline === null || prepared.deadline <= clock()) return { status: 'expired' }
    return copyAllowed({ ...prepared.result, recheckBy: new Date(prepared.deadline) })
  }
  // Only the application's full client can read computers and open sign-ins; a narrower one keeps the saved proof.
  const standIns = uoaPersonStandInStore(prisma)
  Object.defineProperty(admission, 'personStandIn', {
    value: async (scope: UoaPersonStandInScope) => standIns
      ? resolveUoaPersonStandIn(standIns, scope, new Date(clock())) : scope.uoaIdentity,
    writable: false, configurable: false, enumerable: false,
  })
  Object.defineProperty(admission, 'assuranceResolver', {
    value: deps.assuranceResolver ?? deps.settings?.assuranceResolver,
    writable: false, configurable: false, enumerable: false,
  })
  return admission
}
