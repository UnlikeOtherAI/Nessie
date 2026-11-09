import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { fetchTeamHostUrl, type TenantOrganisation } from '../../facades/team/tenant-host'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { createApiClient } from '../../lib/api-client'
import { isNativeShell, resolveTeamSwitchDestination } from '../../lib/tenant-navigation'
import { teamsFromMe, type Team } from '../../lib/teams'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { TenantBrandFrame, TenantSignInButton, initialsOf } from './tenant-brand'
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

  // Only this person's own memberships, and only those inside the organisation
  // whose address they opened.
  const teams = useMemo(
    () =>
      teamsFromMe(me).filter((team) => team.organizationId === organisation.externalOrgId),
    [me, organisation.externalOrgId],
  )

  const signedIn = sessionState === 'authenticated' && Boolean(me)
  const [busyTeamId, setBusyTeamId] = useState<string | null>(null)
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
    if (busyTeamId) return
    setError(null)
    setNeedsCanonicalSignIn(false)
    setBusyTeamId(team.teamId)
    try {
      if (tenantTeamSwitchNeeded(me, { externalOrgId: team.organizationId, externalTeamId: team.teamId })) {
        await switchUoaTeam({ organizationId: team.organizationId, teamId: team.teamId })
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
        window.location.assign(await prepareTenantDocumentNavigation(destination.href, readCurrentToken()))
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
      setBusyTeamId(null)
    }
  }

  return (
    <TenantBrandFrame organisation={organisation}>
      {!signedIn ? (
        <TenantSignInButton signInOrigin={signInOrigin} />
      ) : teams.length === 0 ? (
        <div className="grid justify-items-center gap-4">
          <p className="max-w-sm text-center text-sm text-[color:var(--tx3)]">
            {t('tenantPortal.noTeams', { name: organisation.name })}
          </p>
          <TenantSignInButton signInOrigin={signInOrigin} chooseTeam={Boolean(signInOrigin)} />
        </div>
      ) : (
        <div className="grid justify-items-center gap-3">
        <ul className="flex flex-wrap items-stretch justify-center gap-3">
          {teams.map((team) => (
            <li key={team.teamId}>
              <button
                className={[
                  'flex w-36 flex-col items-center gap-3 rounded-[var(--radius-lg)]',
                  'border border-[color:var(--bd)] bg-[color:var(--surface)] p-4',
                  'text-center text-sm hover:border-[color:var(--accent)]',
                  'disabled:opacity-60',
                ].join(' ')}
                disabled={busyTeamId !== null}
                aria-busy={busyTeamId === team.teamId}
                onClick={() => void openTeam(team)}
                type="button"
              >
                {team.avatarImageUrl ? (
                  <img
                    alt=""
                    className="h-12 w-12 rounded-[var(--radius-md)] object-cover"
                    src={team.avatarImageUrl}
                  />
                ) : (
                  <div
                    aria-hidden
                    className={[
                      'flex h-12 w-12 items-center justify-center rounded-[var(--radius-md)]',
                      'bg-[color:var(--bg2)] font-medium text-[color:var(--tx2)]',
                    ].join(' ')}
                  >
                    {initialsOf(team.label)}
                  </div>
                )}
                <span className="line-clamp-2 font-medium">{team.label}</span>
              </button>
            </li>
          ))}
        </ul>
        {needsCanonicalSignIn ? <TenantSignInButton signInOrigin={signInOrigin} returnToTenant={false} /> : null}
        {error ? <p className="max-w-sm text-center text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
        </div>
      )}
    </TenantBrandFrame>
  )
}
