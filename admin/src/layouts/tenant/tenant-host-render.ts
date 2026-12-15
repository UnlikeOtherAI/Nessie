/**
 * What a tenant hostname renders, as a decision separate from rendering it.
 *
 * `TenantHostGate` used to answer this with a chain of early returns, and the
 * defect that chain hid is the reason this is a function: the app fell through
 * to `children` whenever the team behind the address was not *known* to be
 * wrong — a failed `/api/hosts/team`, an unanswered one, a session that had
 * not loaded yet — and rendered the previous team's channels under a URL
 * naming a different one. Written as branches over the facts, the fall-through
 * has to be spelled out, and the tests below it can enumerate every state
 * instead of matching the source.
 *
 * The rule the branches encode: **on a team address, the app renders only when
 * the address has been verified and the session is on the team it names.**
 * Anything else is either still deciding, or a refusal.
 *
 * An organisation's address follows the same rule once it is known to be a
 * team's. For somebody with exactly one team in the organisation,
 * `/api/hosts/team` answers that hostname with it, and from there the two
 * kinds of address are one case. With none or several it answers no team,
 * which on an organisation's address is not a refusal: it is the portal.
 */

export type TenantHostRender =
  /** The hostname has not resolved yet, and it could be a tenant's. */
  | 'resolving'
  /** A native shell is leaving this host; draw nothing on the way out. */
  | 'recovering'
  /** An organisation's front door: its way in, or the teams this person has there. */
  | 'portal'
  /** A team address with nobody signed in: the tenant's branded way in. */
  | 'sign-in'
  /** An address this session cannot open, or cannot be shown to be able to. */
  | 'unavailable'
  /** An address that has not finished agreeing with the session. */
  | 'waiting'
  /** The ordinary app. */
  | 'app'

export const tenantHostRender = ({
  hostKind,
  hostResolved,
  hostFailed = false,
  recovering,
  sessionState,
  signedIn,
  switchNeeded,
  switchState,
  teamAnswered,
  teamFailed,
  teamKnown,
}: {
  /** What `/api/hosts/resolve` said; null for an ordinary host. */
  hostKind: 'organisation' | 'team' | null
  /** Whether that question has been answered at all. */
  hostResolved: boolean
  /** Public resolution failed; the hostname has not been verified as ordinary. */
  hostFailed?: boolean
  recovering: boolean
  sessionState: 'loading' | 'unauthenticated' | 'bootstrap' | 'authenticated'
  /**
   * A bearer exists. Deliberately not the same as an authenticated session:
   * the token is read synchronously from storage, so it is present before
   * `/api/auth/me` has answered.
   */
  signedIn: boolean
  /**
   * The session is not on this address's team yet. True before the switch is
   * even sent — it is fired from an effect, so a gate that waited only for
   * `switchState` would paint one frame of the previous organisation's
   * workspace first.
   */
  switchNeeded: boolean
  switchState: 'idle' | 'switching' | 'failed'
  /** `/api/hosts/team` has answered, either way. */
  teamAnswered: boolean
  teamFailed: boolean
  /**
   * It answered with ids: the team a team address names, or the only team
   * this person has behind an organisation's address.
   */
  teamKnown: boolean
}): TenantHostRender => {
  if (recovering) return 'recovering'
  if (hostFailed) return 'unavailable'
  if (!hostResolved) return 'resolving'
  if (hostKind === null) return 'app'

  if (hostKind === 'organisation') {
    // Nobody to open a team for: the organisation's own door, which carries
    // its sign-in. First-run setup has no team to open either.
    if (!signedIn || sessionState === 'unauthenticated' || sessionState === 'bootstrap') {
      return 'portal'
    }
    // The portal is always a right answer on this hostname — it lists only
    // what the session already holds — so a lookup that failed falls back to
    // it rather than refusing an address that has somewhere to go.
    if (teamFailed) return 'portal'
    if (!teamAnswered) return 'waiting'
    // None here, or several to choose between.
    if (!teamKnown) return 'portal'
  } else {
    // Signed out on a team address: the tenant's own door, never the product's
    // marketing page, which is what a customer's people used to get.
    if (sessionState === 'unauthenticated') return 'sign-in'
    // First-run setup owns the screen; a tenant's branding must not interrupt it.
    if (sessionState === 'bootstrap') return 'app'
    if (!signedIn) return 'waiting'
    // Ids this deployment could not produce. `{team: null}` does not mean "no
    // team here" — the hostname already resolved as a team, so it means UOA
    // could not be reached or the team is no longer federated. Either way the
    // address cannot be verified, and an address that cannot be verified must
    // not be served.
    if (teamFailed || (teamAnswered && !teamKnown)) return 'unavailable'
  }

  // From here the hostname names one team, whichever kind it is. A refused
  // switch leaves the session on its old team for good.
  if (switchState === 'failed') return 'unavailable'
  if (switchState === 'switching' || switchNeeded || !teamAnswered) return 'waiting'
  // The session has to have answered too, or the routes below mount and fetch
  // in whatever team the previous page left behind.
  if (sessionState !== 'authenticated') return 'waiting'
  return 'app'
}
