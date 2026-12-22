import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'
import { fetchTeamHostUrl, useTenantHost } from '../../facades/team/tenant-host'
import { createSessionAuthClient } from '../../lib/api-client'
import { isNativeShell } from '../../lib/tenant-navigation'
import { readTenantReturn } from '../../lib/tenant-return'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { teamsFromMe, type Team } from '../../lib/teams'
import { teamAddressPath } from '../../lib/team-path'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { EntryCard, EntryRefusal } from '../../components/primitives/EntryCard'
import { ProgramTeamList } from './ProgramTeamList'
import { openingTeamIdentity } from '../../lib/opening-team'
import { selectedTeamInterface } from '../../facades/team/interface'
import { EntryHold, useEntryDeparture } from '../../providers/EntryStageProvider'

/**
 * Shared browser entry never becomes a second home for a hosted team.
 *
 * The family address is shared too, but it is the home of every family
 * (docs/standards/team-hosts.md, "A family has no address of its own"): a
 * session on a family stays, and a session on a work team is carried to
 * that team's own address. On the shared entry a family session goes to the
 * family address, which `/api/hosts/address` names for it.
 */
export const HostedBrowserEntry = ({ children }: { children: ReactNode }) => {
  const { data: host } = useTenantHost()
  const {
    admission, me, token, readCurrentToken, readCurrentUserId, readCurrentAccountSlot,
    refreshAccessToken, sessionMode,
  } = useAuthSession()
  const location = useLocation()
  const navigate = useOpenRoute()
  const { t } = useTranslation('shell')
  const { t: tSettings } = useTranslation('settings')
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const attempt = useRef<{ key: string; result: Promise<string> } | null>(null)
  const depart = useEntryDeparture()
  const opening = openingTeamIdentity({ me })
  const sessionInterface = selectedTeamInterface(me)
  const livesHere = host?.kind === null && host.interfaceApp?.interface === sessionInterface
  const shared = host?.kind === null && Boolean(host.teamHostBaseDomain) && !isNativeShell() && !livesHere
  const teamId = me?.uoaTeams?.find((entry) => entry.active)?.teamId
  const route = `${location.pathname}${location.search}${location.hash}`
  const request = location.pathname === '/settings/security' && new URLSearchParams(location.search).get('authorize')
  const chooseTeam = shared && Boolean(request)
  const [choosing, setChoosing] = useState<Team | null>(null)
  const returnPending = Boolean(readTenantReturn())
  useEffect(() => {
    if (!shared || chooseTeam || !teamId || !token || returnPending) return
    let abandoned = false
    setFailed(false)
    // StrictMode replays effects and the navigation ledger can replace the
    // location object without changing the route. Keep one attempt for this
    // exact session/team/route until the person asks to retry.
    const key = JSON.stringify([token, teamId, route, retry])
    const sessionAuth = { admission, refreshAccessToken, sessionMode }
    if (attempt.current?.key !== key) attempt.current = { key, result: (async () => {
        const address = await fetchTeamHostUrl(
          createSessionAuthClient(token, sessionAuth), teamId, { throwOnError: true },
        )
        if (!address) throw new Error('Team address unavailable')
        const target = new URL(address)
        return prepareTenantDocumentNavigation(
          new URL(teamAddressPath(target, route), target.origin).href,
          readCurrentToken() ?? token,
          sessionAuth,
        )
      })() }
    void attempt.current.result
      // The wait below already names the team; the departure keeps that name.
      .then((href) => { if (!abandoned) depart(href, { replace: true }) })
      .catch(() => { if (!abandoned) setFailed(true) })
    return () => { abandoned = true }
  }, [admission, depart, shared, chooseTeam, teamId, token, readCurrentToken, refreshAccessToken,
    returnPending, route, retry, sessionMode])
  if (!shared) return <>{children}</>
  if (chooseTeam && request) {
    const choose = async (team: Team) => {
      const slot = readCurrentAccountSlot()
      setChoosing(team)
      setFailed(false)
      try {
        const address = await fetchTeamHostUrl(
          createSessionAuthClient(readCurrentToken() ?? token, { admission, refreshAccessToken, sessionMode }),
          team.teamId,
          { throwOnError: true },
        )
        if (slot !== readCurrentAccountSlot() || me?.user.id !== readCurrentUserId()) {
          setChoosing(null)
          return
        }
        if (!address) throw new Error('Team address unavailable')
        const target = new URL(address)
        target.pathname = teamAddressPath(target, '/settings/security')
        target.search = new URLSearchParams({ authorize: request, approvalOrg: team.organizationId,
          approvalTeam: team.teamId }).toString()
        // TenantReturnHandoff verifies membership and carries this request through sign-in.
        const login = new URL('/login', window.location.origin)
        login.searchParams.set('return', target.href)
        await navigate(login.pathname + login.search)
      } catch {
        setFailed(true)
        setChoosing(null)
      }
    }
    if (choosing) return <EntryHold identity={{ name: choosing.label, imageUrl: choosing.avatarImageUrl ?? null }} />
    const teams = teamsFromMe(me, 'work')
    return <EntryCard>
      <h1 className="text-balance text-lg font-semibold text-[var(--tx)]">{tSettings('pairedAgents.chooseTeam')}</h1>
      {teams.length > 1 && <p className="text-sm text-[var(--tx2)]">{tSettings('pairedAgents.chooseTeamHint')}</p>}
      {(failed || teams.length === 0) && <p role="alert">{t('tenantPortal.addressUnavailable')}</p>}
      <ProgramTeamList teams={teams} onChoose={choose} />
    </EntryCard>
  }
  if (!failed && teamId) return <EntryHold identity={opening} />
  // An unavailable address is a recovery state, not a waiting one.
  return (
    <EntryRefusal message={t('tenantPortal.addressUnavailable')}>
      {failed ? <button className="admin-button admin-button-primary" onClick={() => setRetry((value) => value + 1)}
        type="button">
        {t('tenantPortal.tryAgain')}
      </button> : null}
      <a className="team-opening__link" href={host?.signInOrigin ?? '/'}>
        {t('tenantPortal.openNessie')}
      </a>
    </EntryRefusal>
  )
}
