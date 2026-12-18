import { UOA_GUEST_ROLE, type UoaSessionIdentity } from '@nessie/schemas'
import {
  createLiveOrganizationCache,
  isUoaAuthorizationUnavailableRejection,
  liveCacheKey,
  UOA_DECISION_MAX_AGE_MS,
  type UoaAuthorityFailure,
  type UoaGuestStanding,
} from '@nessie/runtime'
import {
  readUoaOrganizationRoleContext,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  type UoaRosterDeps,
} from '@nessie/team-admin'

import { mapUoaMemberRole } from './uoa-roles.js'

export type UoaRequestAuthorization =
  | { status: 'allowed'; role: string; teamRoles?: Record<string, string>; externalTeamIds?: string[]
    /** The session's team is one they are a guest of: an ordinary member there, of fewer projects. */
    guest?: UoaGuestStanding }
  | { status: 'forbidden'; authorityFailure?: UoaAuthorityFailure }
  | { status: 'unavailable'; authorityFailure?: UoaAuthorityFailure }

/**
 * A local access JWT is not proof of current UOA membership. The signed
 * /org/me path rechecks credential epoch, organisation status and the active
 * team's membership before returning its live organisation role. This read
 * keeps nothing across requests, including upstream failures; concurrent
 * requests of one session only share the read already in flight.
 *
 * Selected-team HTTP admission does not call it: its roles come from the
 * human-admission decision, which a GET/HEAD may reuse until UOA's
 * `recheck_by` (at most thirty minutes) while writes and upgrades ask afresh
 * (`request-admission.ts`). Organisation-only admission reuses an allowed
 * answer for a GET/HEAD the same way (`createHeldUoaRequestAuthorization`);
 * its writes, session issuance and credential paths call this read every time.
 */
export const authorizeUoaRequest = async (
  organizationId: string,
  identity: UoaSessionIdentity | undefined,
  deps: UoaRosterDeps = {},
): Promise<UoaRequestAuthorization> => {
  try {
    const current = await readUoaOrganizationRoleContext(organizationId, identity, deps)
    const { guest } = current
    // A guest of the session's own team works in it as an ordinary member;
    // being a guest of some other team admits nobody here.
    const role = mapUoaMemberRole(current.role) ?? (guest ? 'member' : null)
    if (!role) return { status: 'forbidden' }
    if (!guest || !identity) return { status: 'allowed', role, teamRoles: current.teamRoles,
      ...(current.teamIds ? { externalTeamIds: current.teamIds } : {}) }
    return { status: 'allowed', role, guest,
      teamRoles: { ...current.teamRoles, [identity.teamId]: UOA_GUEST_ROLE },
      externalTeamIds: [...current.teamIds ?? Object.keys(current.teamRoles), identity.teamId] }
  } catch (error) {
    if (error instanceof UoaRosterUnavailableError) return { status: 'unavailable',
      ...(error.authorityFailure ? { authorityFailure: error.authorityFailure } : {}) }
    if (error instanceof UoaRosterRejectedError) {
      // UOA returns 400 when fetching the product's config JWT fails, and
      // production may omit the error code. Neither that integration failure
      // nor a timeout/rate limit proves this person's access was revoked.
      return { status: isUoaAuthorizationUnavailableRejection(error) ? 'unavailable' : 'forbidden',
        authorityFailure: error.authorityFailure }
    }
    if (error instanceof UoaRosterIdentityError) {
      return { status: 'forbidden' }
    }
    throw error
  }
}

type Allowed = Extract<UoaRequestAuthorization, { status: 'allowed' }>
class NotHeld extends Error {
  constructor(readonly answer: UoaRequestAuthorization) { super('not held') }
}
const copyAllowed = (value: Allowed): Allowed => ({ ...value,
  ...(value.teamRoles ? { teamRoles: { ...value.teamRoles } } : {}),
  ...(value.externalTeamIds ? { externalTeamIds: [...value.externalTeamIds] } : {}) })

/**
 * Organisation-only admission for a read: an allowed UOA answer is held for up
 * to thirty minutes (UOA's own `recheck_by` ceiling) per asker — organisation,
 * subject, active team, credential epoch and proof. A refusal or an outage is
 * never held. Request admission still checks the session, token version and
 * encrypted custody row locally on every request, and a UOA change signal
 * (`invalidateUoaLiveCaches`, broadcast to every process) drops held answers.
 * One per server, never module state.
 */
export const createHeldUoaRequestAuthorization = (
  authorize: typeof authorizeUoaRequest,
  options: { now?: () => number } = {},
) => {
  const held = createLiveOrganizationCache<Allowed>({
    copy: copyAllowed,
    maxEntries: 512,
    maxInFlight: 64,
    maxWeight: 512,
    ...(options.now ? { now: options.now } : {}),
    overloaded: () => new NotHeld({ status: 'unavailable' }),
    ttlMs: UOA_DECISION_MAX_AGE_MS,
    weigh: () => 1,
  })
  return async (organizationId: string, identity: UoaSessionIdentity | undefined): Promise<UoaRequestAuthorization> => {
    if (!identity) return authorize(organizationId, identity)
    try {
      const key = liveCacheKey(organizationId, identity, identity.organizationId)
      return await held.read(key, organizationId, async () => {
        const answer = await authorize(organizationId, identity)
        if (answer.status !== 'allowed') throw new NotHeld(answer)
        return answer
      })
    } catch (error) {
      if (error instanceof NotHeld) return error.answer
      throw error
    }
  }
}
