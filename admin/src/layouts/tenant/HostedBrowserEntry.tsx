import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { fetchTeamHostUrl, useTenantHost } from '../../facades/team/tenant-host'
import { createApiClient } from '../../lib/api-client'
import { isNativeShell } from '../../lib/tenant-navigation'
import { readTenantReturn } from '../../lib/tenant-return'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { teamAddressPath } from '../../lib/team-path'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { EntryRefusal } from '../../components/primitives/EntryCard'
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
  const { me, token } = useAuthSession()
  const location = useLocation()
  const { t } = useTranslation('shell')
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
  const returnPending = Boolean(readTenantReturn())
  useEffect(() => {
    if (!shared || !teamId || !token || returnPending) return
    let abandoned = false
    setFailed(false)
    // StrictMode replays effects and the navigation ledger can replace the
    // location object without changing the route. Keep one attempt for this
    // exact session/team/route until the person asks to retry.
    const key = JSON.stringify([token, teamId, route, retry])
    if (attempt.current?.key !== key) attempt.current = { key, result: (async () => {
        const address = await fetchTeamHostUrl(createApiClient(token), teamId, { throwOnError: true })
        if (!address) throw new Error('Team address unavailable')
        const target = new URL(address)
        return prepareTenantDocumentNavigation(
          new URL(teamAddressPath(target, route), target.origin).href, token,
        )
      })() }
    void attempt.current.result
      // The wait below already names the team; the departure keeps that name.
      .then((href) => { if (!abandoned) depart(href, { replace: true }) })
      .catch(() => { if (!abandoned) setFailed(true) })
    return () => { abandoned = true }
  }, [depart, shared, teamId, token, returnPending, route, retry])
  if (!shared) return <>{children}</>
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
