/**
 * The one place an automatic domain rule turns into team membership.
 * Plan: docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md §9.
 *
 * It lives in this package, not in `api/src/services`, because both callers
 * need it: the sign-in provisioning job and the reconciliation job, both in the
 * worker, which cannot import api services. Keeping it single also keeps its
 * two invariants in one readable place:
 *
 *  1. **Every grant carries a principal.** A rule records the administrator who
 *     authorized it; each call mints a fresh 60-second org-scoped subject
 *     assertion for that subject, so UOA re-resolves their live organisation
 *     membership and role on every single call. That is the authorization —
 *     Nessie never writes a membership row and never falls back to backend
 *     mode, which applies no role check at all. It is also what makes
 *     "re-check authorization before every batch" a mechanism rather than a
 *     claim: the assertion is minted per batch and verified upstream.
 *
 *  2. **Never send a role.** `addTeamMember` forwards `teamRole` whenever it
 *     is given, and UOA's member add is becoming an upsert, so passing
 *     `'member'` would silently demote an existing team owner. Membership is
 *     read first and the add is skipped entirely when the person is already
 *     there, exactly as the manual team-access route does.
 */

import type { PrismaClient } from '@prisma/client'
import { createUoaSubjectAssertion, UoaOrgRequestRejectedError } from '@nessie/runtime'

import { addTeamMember } from './uoa-org-roster-pages.js'
import { listOrganisationMemberTeamAccess } from './uoa-org-members.js'
import {
  delegatedSettings,
  UoaRosterRejectedError,
  type UoaRosterDeps,
} from './uoa-org-roster.js'

import { AutomaticGrantLeaseLost, claimAutomaticGrant, renewAutomaticGrant, settleAutomaticGrant }
  from './automatic-membership-lease.js'

/**
 * The two UOA calls a grant makes, injectable so tests can drive every branch
 * without a network. Same seam convention as `rosterDeps` and the DNS resolver;
 * production passes nothing.
 */
export type AutomaticGrantUpstream = {
  listTeamAccess: typeof listOrganisationMemberTeamAccess
  addTeamMember: typeof addTeamMember
  /**
   * Awaited before EVERY upstream request. One grant makes two — the
   * per-subject pre-read and the add — so pacing once per grant would let
   * through twice the intended rate.
   */
  pace?: (renewLease: () => Promise<void>) => Promise<void>
}

export const defaultAutomaticGrantUpstream: AutomaticGrantUpstream = {
  addTeamMember,
  listTeamAccess: listOrganisationMemberTeamAccess,
}

export type AutomaticGrantOutcome =
  | 'granted'
  | 'replayed_grant'
  | 'skipped_existing'
  | 'skipped_no_such_team'
  | 'in_flight'
  | 'failed'
  | 'unauthorized'

export type AutomaticGrantSource = 'signin' | 'reconcile'

export type AutomaticGrantPrisma = Pick<
  PrismaClient,
  'automaticMembershipGrant' | 'automaticMembershipRule'
>

export type AutomaticGrantRule = {
  id: string
  teamId: string
  /** For the health alert's message; never used for authorization. */
  teamName: string | null
  externalOrgId: string
  externalTeamId: string
  authorizedByUoaSub: string
  authorizedTokenVersion: number
  authorizedAssuranceCredentialId: string | null
  authorizedTeamId: string
}

export type AutomaticGrantResult = {
  grantId?: string
  grantReconciliationId?: string | null
  outcome: AutomaticGrantOutcome
  reason?: string
  /**
   * Set only on the call that actually moved the rule into
   * `needs_reauthorization`, so the caller alerts exactly once per transition
   * rather than once per person in a long reconciliation.
   */
  healthTransition?: { healthRevision: number }
}

/**
 * Mint the acting principal for one upstream call. Deliberately per call and
 * never cached: a stale assertion would be exactly the missing liveness check
 * this design exists to provide. The audience matches
 * `withUoaOrgRosterSubjectAssertion`, which is what UOA validates.
 */
const assertionDepsFor = async (
  rule: AutomaticGrantRule,
  deps: UoaRosterDeps,
): Promise<UoaRosterDeps> => {
  if (!rule.authorizedAssuranceCredentialId) throw new UoaRosterRejectedError(
    'Original sign-in assurance is required; authorize this rule again.', 403)
  const settings = delegatedSettings(deps.assuranceResolver)
  return {
    ...deps,
    subjectAssertion: await createUoaSubjectAssertion(
      settings,
      {
        organizationId: rule.externalOrgId,
        subject: rule.authorizedByUoaSub,
        teamId: rule.authorizedTeamId,
        tokenVersion: rule.authorizedTokenVersion,
        assuranceCredentialId: rule.authorizedAssuranceCredentialId,
      },
      `${settings.authBaseUrl}/org`,
    ),
  }
}

/** UOA refusing the authorizer is an authorization loss, not a transport fault. */
const isAuthorizationLoss = (error: unknown): boolean =>
  (error instanceof UoaRosterRejectedError || error instanceof UoaOrgRequestRejectedError)
  && (error.statusCode === 401 || error.statusCode === 403)

/**
 * Move a rule to the state that names its remedy, per
 * docs/standards/capability-health-alerts.md. The revision bump is what makes
 * the alert exactly-once per transition; a rule already in the state is left
 * alone so a long reconciliation cannot re-alert on every batch.
 */
export const markRuleNeedsReauthorization = async (
  prisma: AutomaticGrantPrisma,
  ruleId: string,
  reason: string,
): Promise<{ healthRevision: number } | null> => {
  const moved = await prisma.automaticMembershipRule.updateMany({
    where: { id: ruleId, healthState: 'ok' },
    data: {
      healthReason: reason.slice(0, 500),
      healthRevision: { increment: 1 },
      healthState: 'needs_reauthorization',
    },
  })
  if (moved.count !== 1) return null
  // Read back the revision the transition produced: it is what makes the
  // caller's alert exactly-once, through `user_alerts (user_id, event_key)`.
  const rule = await prisma.automaticMembershipRule.findUnique({
    select: { healthRevision: true },
    where: { id: ruleId },
  })
  return rule ? { healthRevision: rule.healthRevision } : null
}

/**
 * Grant one person membership of one rule's team, idempotently.
 *
 * The caller is responsible for having already checked that the rule is
 * enabled, its domain active, the instance flag on and the organisation's
 * emergency stop not engaged — those are cheap reads it does once per batch.
 * This function owns the ledger, the principal and the upstream call.
 */
export const grantAutomaticMembership = async (
  prisma: AutomaticGrantPrisma,
  rule: AutomaticGrantRule,
  uoaSub: string,
  source: AutomaticGrantSource,
  deps: UoaRosterDeps = {},
  upstream: AutomaticGrantUpstream = defaultAutomaticGrantUpstream,
  reconciliationId?: string,
): Promise<AutomaticGrantResult> => {
  const claim = await claimAutomaticGrant(prisma, rule.id, uoaSub, source)
  if (!('lease' in claim)) return claim
  const renew = () => renewAutomaticGrant(prisma, claim.lease)
  const settle = (outcome: string, reason?: string) => settleAutomaticGrant(prisma, claim.lease,
    { outcome, failureReason: reason?.slice(0, 500) ?? null })
  const beforeRequest = async () => {
    await renew()
    await upstream.pace?.(renew)
    await renew()
    const asserted = await assertionDepsFor(rule, deps)
    await renew()
    return asserted
  }

  try {
    const access = await upstream.listTeamAccess(rule.externalOrgId, uoaSub, await beforeRequest())
    const target = access.items.find((team) => team.id === rule.externalTeamId)
    if (!target) {
      await settle('attempted', 'UnlikeOtherAI did not offer this team for this person.')
      return { outcome: 'skipped_no_such_team' }
    }
    if (target.hasAccess) {
      await settle('skipped_existing')
      return { outcome: 'skipped_existing' }
    }
    // UOA chooses the ordinary role; an upsert must never demote an owner.
    await upstream.addTeamMember(
      { externalOrgId: rule.externalOrgId, externalTeamId: rule.externalTeamId },
      { uoaSub }, await beforeRequest(),
    )
    await settleAutomaticGrant(prisma, claim.lease, {
      outcome: 'granted', reconciliationId: reconciliationId ?? null,
      auditIntent: { authorizedByUoaSub: rule.authorizedByUoaSub, teamId: rule.teamId, source, uoaSub },
    })
    return { outcome: 'granted', grantId: claim.grantId }
  } catch (error) {
    if (error instanceof AutomaticGrantLeaseLost) return { outcome: 'in_flight' }
    const reason = error instanceof Error ? error.message : 'unknown error'
    try {
      await settle(isAuthorizationLoss(error) ? 'failed' : 'attempted', reason)
    } catch (settlementError) {
      if (settlementError instanceof AutomaticGrantLeaseLost) return { outcome: 'in_flight' }
      throw settlementError
    }
    if (isAuthorizationLoss(error)) {
      const transition = await markRuleNeedsReauthorization(prisma, rule.id, reason)
      return { outcome: 'unauthorized', reason, ...(transition ? { healthTransition: transition } : {}) }
    }
    return { outcome: 'failed', reason }
  }
}
