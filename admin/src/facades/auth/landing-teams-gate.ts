import { NESSIE_WEBSITE_ORIGIN } from '@nessie/sign-in-surface'

/**
 * Whether the sign-in page may ask for, and show, the signed-in team list.
 *
 * `GET /api/auth/landing-teams` answers the website's own origins and refuses
 * every other one, the app's included (docs/standards/team-hosts.md). The
 * sign-in page is on that origin only where the website serves it
 * (nessie.works/login); a native shell, a local install and an enterprise host
 * would each make a request that can only be refused, so they do not ask.
 *
 * A device that remembers a sign-out does not ask either. The read lists every
 * refresh family the browser still holds and names no slot, so it cannot leave
 * out the one a person signed out of whose revocation was lost, or an older
 * duplicate that was only hidden (lib/account-slots.ts,
 * providers/ambient-refresh-gate.ts). Shown here, either would come back as a
 * team one press away. The accounts list filters them, and stands in.
 */
export const canReadLandingTeams = ({ pageOrigin, signedOutHere }: {
  pageOrigin: string
  /** The ambient-refresh fence is set, or a signed-out slot is still remembered. */
  signedOutHere: boolean
}): boolean => pageOrigin === NESSIE_WEBSITE_ORIGIN && !signedOutHere
