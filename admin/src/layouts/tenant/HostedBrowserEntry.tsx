import { useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { fetchTeamHostUrl, useTenantHost } from '../../facades/team/tenant-host'
import { createApiClient } from '../../lib/api-client'
import { isNativeShell } from '../../lib/tenant-navigation'
import { readTenantReturn } from '../../lib/tenant-return'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { teamAddressPath } from '../../lib/team-path'
import { useAuthSession } from '../../providers/AuthSessionProvider'

/** Shared browser entry never becomes a second home for a hosted team. */
export const HostedBrowserEntry = ({ children }: { children: ReactNode }) => {
  const { data: host } = useTenantHost()
  const { me, readCurrentToken } = useAuthSession()
  const location = useLocation()
  const { t } = useTranslation('shell')
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const shared = host?.kind === null && Boolean(host.teamHostBaseDomain) && !isNativeShell()
  const team = me?.uoaTeams?.find((entry) => entry.active)
  const returnPending = Boolean(readTenantReturn())
  useEffect(() => {
    if (!shared || !team || returnPending) return
    let abandoned = false
    setFailed(false)
    void fetchTeamHostUrl(createApiClient(readCurrentToken()), team.teamId, { throwOnError: true })
      .then(async (address) => {
        if (!address) throw new Error('Team address unavailable')
        const target = new URL(address)
        const route = `${location.pathname}${location.search}${location.hash}`
        const href = await prepareTenantDocumentNavigation(
          new URL(teamAddressPath(target, route), target.origin).href, readCurrentToken(),
        )
        if (!abandoned) window.location.replace(href)
      })
      .catch(() => { if (!abandoned) setFailed(true) })
    return () => { abandoned = true }
  }, [shared, team, returnPending, location, readCurrentToken, retry])
  if (!shared) return <>{children}</>
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6">
      <p role={failed || !team ? 'alert' : 'status'}>
        {failed || !team ? t('tenantPortal.addressUnavailable') : t('loadingTeam')}
      </p>
      {failed ? <button className="underline" onClick={() => setRetry((value) => value + 1)} type="button">
        {t('tenantPortal.tryAgain')}
      </button> : null}
      {failed || !team ? <a className="underline" href={host?.signInOrigin ?? '/'}>
        {t('tenantPortal.openNessie')}
      </a> : null}
    </main>
  )
}
