import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EntryCardActions } from '../../components/primitives/EntryCard'
import { IdentityTile } from '../../components/primitives/IdentityTile'
import { fetchTeamHostUrl, type TenantOrganisation } from '../../facades/team/tenant-host'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { createApiClient } from '../../lib/api-client'
import { readTenantHandoffUrl, tenantHandoffNavigation } from '../../lib/browser-handoff'
import { identityInitials } from '../../lib/identity-shape'
import { teamDirectoryImageUrl } from '../../lib/team-avatar'
import { isNativeShell, resolveTeamSwitchDestination } from '../../lib/tenant-navigation'
import { teamsFromMe, type Team } from '../../lib/teams'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { EntryHold, useEntryDeparture } from '../entry/EntryStage'
import { TenantBrandFrame, TenantSignInButton } from './tenant-brand'
import { tenantTeamSwitchNeeded } from './tenant-team-switch'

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
 * Sign-in itself happens on the product's canonical origin: UOA matches
 * redirect URLs byte-for-byte and tenant hostnames are created at runtime, so
 * they can never be registered redirect targets. The visitor is handed off and
 * returned here.
 */

export const OrgPortal = ({
  organisation,
  signInOrigin,
}: {
  organisation: TenantOrganisation
  signInOrigin: string | null
}) => {
  const { t } = useTranslation('shell')
  const { me, readCurrentToken, sessionState, switchUoaTeam } = useAuthSession()
  const depart = useEntryDeparture()

  // Only this person's own memberships, and only those inside the organisation
  // whose address they opened.
  const teams = useMemo(
    () =>
      teamsFromMe(me).filter((team) => team.organizationId === organisation.externalOrgId),
    [me, organisation.externalOrgId],
  )

  const signedIn = sessionState === 'authenticated' && Boolean(me)
  const [openingTeam, setOpeningTeam] = useState<Team | null>(null)
  const [needsCanonicalSignIn, setNeedsCanonicalSignIn] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /**
   * Enter a team from the portal.
   *
   * The same silent switch the team picker runs — not a bare navigation, which
   * would land in the shell with the session still pointing at whichever team
   * it last held.
   */
  const openTeam = async (team: Team) => {
    if (openingTeam) return
    setError(null)
    setNeedsCanonicalSignIn(false)
    setOpeningTeam(team)
    const identity = { name: team.label, imageUrl: team.avatarImageUrl ?? null }
    try {
      // From the organisation's root there is no cold link to resume, so the
      // switch answers with the team's address and its handoff, and landing
      // asks for neither (lib/browser-handoff.ts).
      const atRoot = window.location.pathname === '/'
      let handoffUrl: string | null = null
      if (tenantTeamSwitchNeeded(me, { externalOrgId: team.organizationId, externalTeamId: team.teamId })) {
        handoffUrl = readTenantHandoffUrl(await switchUoaTeam({
          organizationId: team.organizationId, teamId: team.teamId, ...(atRoot ? { browserHandoff: true } : {}),
        }))
      }
      if (handoffUrl) {
        depart(tenantHandoffNavigation(handoffUrl), { identity })
        return
      }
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
        fetchTeamUrl: () => fetchTeamHostUrl(createApiClient(readCurrentToken()), team.teamId, { throwOnError: true }),
        inNativeShell: isNativeShell(),
      })
      if (destination.kind === 'document') {
        depart(await prepareTenantDocumentNavigation(destination.href, readCurrentToken()), { identity })
        return
      }
      if (destination.kind === 'none') {
        setError(t('tenantPortal.addressUnavailable'))
      } else {
        setError(t('tenantPortal.openFailed'))
      }
    } catch (cause) {
      // Leave the portal up rather than a blank screen; the person can retry
      // or pick another team.
      setNeedsCanonicalSignIn(classifyTeamSwitchFailure(cause) === 'reauthorize' && Boolean(signInOrigin))
      setError(formErrorMessage(cause, t('tenantPortal.openFailed')))
    } finally {
      setOpeningTeam(null)
    }
  }

  return (
    <TenantBrandFrame organisation={organisation}>
      {/* The one waiting card, naming the team that was picked, for as long as it is being opened. */}
      {openingTeam ? <EntryHold
        identity={{ name: openingTeam.label, imageUrl: openingTeam.avatarImageUrl ?? null }} /> : null}
      {!signedIn ? (
        <EntryCardActions><TenantSignInButton signInOrigin={signInOrigin} /></EntryCardActions>
      ) : teams.length === 0 ? (
        <>
          <p className="team-opening__message">{t('tenantPortal.noTeams', { name: organisation.name })}</p>
          <EntryCardActions>
            <TenantSignInButton signInOrigin={signInOrigin} chooseTeam={Boolean(signInOrigin)} />
          </EntryCardActions>
        </>
      ) : (
        <>
          <ul className="team-opening__teams">
            {teams.map((team) => (
              <li key={team.teamId}>
                <button
                  className="team-opening__team"
                  disabled={openingTeam !== null}
                  aria-busy={openingTeam?.teamId === team.teamId}
                  onClick={() => void openTeam(team)}
                  type="button"
                >
                  <IdentityTile size={40} imageUrl={teamDirectoryImageUrl(team.avatarImageUrl)} label={team.label}
                    fit="contain" background="var(--accent-soft)" color="var(--accent)"
                    fallback={{ kind: 'initials', text: identityInitials(team.label) }} />
                  <span className="line-clamp-2">{team.label}</span>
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
