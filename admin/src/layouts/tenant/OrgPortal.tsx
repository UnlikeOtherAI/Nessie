import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { EntryCardActions } from '../../components/primitives/EntryCard'
import { Icon } from '../../components/primitives/icons'
import { IdentityTile } from '../../components/primitives/IdentityTile'
import { fetchTeamHostUrl, useTenantHost, type TenantOrganisation } from '../../facades/team/tenant-host'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { createSessionAuthClient } from '../../lib/api-client'
import { readTeamAddressHandoffUrl, tenantHandoffNavigation } from '../../lib/browser-handoff'
import { identityInitials } from '../../lib/identity-shape'
import { teamDirectoryImageUrl } from '../../lib/team-avatar'
import { isNativeShell, resolveTeamSwitchDestination } from '../../lib/tenant-navigation'
import { teamKey, teamsFromMe, type Team } from '../../lib/teams'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useEntryDeparture } from '../../providers/EntryStageProvider'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { useSharedTeamOpening } from '../admin-shell/TeamOpeningProvider'
import type { TeamDeparture } from '../admin-shell/useTeamOpening'
import { TenantBrandFrame, TenantEntrySignIn, TenantSignInButton } from './tenant-brand'
import { tenantTeamSwitchNeeded } from '../../lib/tenant-team-switch'

/**
 * A tenant's own front door, served at `<org>.<base domain>`.
 *
 * Two states, and the split between them is a privacy rule rather than a
 * layout choice:
 *
 * - **Signed out** — the organisation's mark and name, and a way in. The label
 *   is guessable, so showing whose address this is discloses nothing the
 *   hostname did not already.
 * - **Signed in** — the teams THIS PERSON belongs to inside that organisation,
 *   read from their own session. The list is never derived from the hostname,
 *   so a guessable address can never become a directory of a customer's
 *   internal structure. Somebody with exactly one team here does not see this
 *   page at all: `TenantHostGate` opens that team at this address instead.
 *
 * Sign-in starts here: the button opens the provider for this organisation,
 * and the code comes back to the address of the team that was signed into
 * (`TenantEntrySignIn`). Choosing or creating a team, and signing in again
 * after a refused switch, still go through the product's canonical origin.
 */

export const OrgPortal = ({
  organisation,
  signInOrigin,
}: {
  organisation: TenantOrganisation
  signInOrigin: string | null
}) => {
  const { t } = useTranslation('shell')
  const {
    admission, me, readCurrentToken, readCurrentAccountSlot, readCurrentUserId,
    refreshAccessToken, sessionMode, sessionState, switchUoaTeam,
  } = useAuthSession()
  const { data: host } = useTenantHost()
  const depart = useEntryDeparture()
  // The pick is owned above the appearance boundary: applying the switched
  // session remounts this list before the browser has left, and the opening
  // (and its waiting card) must outlive that (admin-shell/TeamOpeningProvider.tsx).
  const { openingTeam, begin, complete, isCurrent: isAttemptCurrent, failure, fail } = useSharedTeamOpening()

  // Only this person's own memberships, and only those inside the organisation
  // whose address they opened.
  const teams = useMemo(
    () =>
      teamsFromMe(me).filter((team) => team.organizationId === organisation.externalOrgId),
    [me, organisation.externalOrgId],
  )

  const signedIn = sessionState === 'authenticated' && Boolean(me)
  const ownFailure = failure?.organizationId === organisation.externalOrgId
    && failure.userId === readCurrentUserId() && failure.accountSlot === readCurrentAccountSlot() ? failure : null
  const error = ownFailure?.message
  const needsCanonicalSignIn = ownFailure?.needsCanonicalSignIn

  /**
   * Enter a team from the portal.
   *
   * The same silent switch the team picker runs — not a bare navigation, which
   * would land in the shell with the session still pointing at whichever team
   * it last held.
   */
  const openTeam = async (team: Team) => {
    const attempt = begin(team)
    if (attempt === null) return
    const userId = readCurrentUserId()
    const accountSlot = readCurrentAccountSlot()
    const isCurrent = (value: number) => isAttemptCurrent(value)
      && readCurrentUserId() === userId && readCurrentAccountSlot() === accountSlot
    const refuse = (message: string, needsCanonicalSignIn = false) => fail(attempt, {
      organizationId: organisation.externalOrgId, userId, accountSlot, message, needsCanonicalSignIn,
    })
    let departure: TeamDeparture | undefined
    try {
      // From the organisation's root there is no cold link to resume, so the
      // switch answers with the team's address and its handoff, and landing
      // asks for neither (lib/browser-handoff.ts).
      const teamDomain = window.location.pathname === '/' ? host?.teamHostBaseDomain : undefined
      let handoffUrl: string | null = null
      if (tenantTeamSwitchNeeded(me, { externalOrgId: team.organizationId, externalTeamId: team.teamId })) {
        const switched = await switchUoaTeam({
          organizationId: team.organizationId, teamId: team.teamId, ...(teamDomain ? { browserHandoff: true } : {}),
        })
        handoffUrl = teamDomain ? readTeamAddressHandoffUrl(switched, teamDomain) : null
      }
      if (!isCurrent(attempt)) return
      if (handoffUrl) {
        depart(tenantHandoffNavigation(handoffUrl))
        departure = 'document'
        return
      }
      const sessionAuth = { admission, refreshAccessToken, sessionMode }
      // Resolve the selected team's address before navigating. Its same-host
      // address recovers a failed cold lookup; another origin must be its
      // verified address rather than a canonical origin with a separate session.
      const destination = await resolveTeamSwitchDestination({
        canonicalOrigin: signInOrigin,
        currentHost: window.location.host,
        currentHostIsTenant: true,
        currentHostServesApp: false,
        currentPath: `${window.location.pathname}${window.location.search}${window.location.hash}`,
        // Read as the session the switch just produced, with a client made
        // now. The one this render was given is bound to the team the session
        // was on before and refuses to run once that has changed, so the
        // lookup was never sent, read as "no address", and every team picked
        // here opened on the canonical origin instead of its own.
        fetchTeamUrl: () => fetchTeamHostUrl(
          createSessionAuthClient(readCurrentToken(), sessionAuth), team.teamId, { throwOnError: true },
        ),
        inNativeShell: isNativeShell(),
      })
      if (!isCurrent(attempt)) return
      if (destination.kind === 'document') {
        const href = await prepareTenantDocumentNavigation(destination.href, readCurrentToken(), sessionAuth)
        if (!isCurrent(attempt)) return
        depart(href)
        departure = 'document'
        return
      }
      if (destination.kind === 'none') {
        refuse(t('tenantPortal.addressUnavailable'))
      } else {
        refuse(t('tenantPortal.openFailed'))
      }
    } catch (cause) {
      // Leave the portal up rather than a blank screen; the person can retry
      // or pick another team.
      if (!isCurrent(attempt)) return
      refuse(formErrorMessage(cause, t('tenantPortal.openFailed')),
        classifyTeamSwitchFailure(cause) === 'reauthorize' && Boolean(signInOrigin))
    } finally {
      complete(attempt, departure)
    }
  }

  return (
    <TenantBrandFrame organisation={organisation}>
      {!signedIn ? (
        <EntryCardActions>
          <TenantEntrySignIn organisation={organisation} signInOrigin={signInOrigin} />
        </EntryCardActions>
      ) : teams.length === 0 ? (
        <>
          <p className="team-opening__message">{t('tenantPortal.noTeams', { name: organisation.name })}</p>
          <EntryCardActions>
            <TenantSignInButton signInOrigin={signInOrigin} chooseTeam={Boolean(signInOrigin)} />
          </EntryCardActions>
        </>
      ) : (
        <>
          <ul className="signin-teams">
            {teams.map((team) => (
              <li key={team.teamId}>
                <button
                  className="signin-team"
                  disabled={openingTeam !== null}
                  aria-busy={openingTeam?.key === teamKey(team)}
                  onClick={() => void openTeam(team)}
                  type="button"
                >
                  <IdentityTile size={40} imageUrl={teamDirectoryImageUrl(team.avatarImageUrl)} label={team.label}
                    fit="contain" background="var(--accent-soft)" color="var(--accent)"
                    fallback={{ kind: 'initials', text: identityInitials(team.label) }} />
                  <span className="signin-team-text"><span className="signin-team-label">{team.label}</span></span>
                  <Icon className="signin-team-chevron" name="chevronRight" size="xs" />
                </button>
              </li>
            ))}
          </ul>
          {needsCanonicalSignIn ? (
            <EntryCardActions>
              <TenantSignInButton signInOrigin={signInOrigin} returnToTenant={false} />
            </EntryCardActions>
          ) : null}
          {error ? <p className="team-opening__message team-opening__message--danger" role="alert">{error}</p> : null}
        </>
      )}
    </TenantBrandFrame>
  )
}
