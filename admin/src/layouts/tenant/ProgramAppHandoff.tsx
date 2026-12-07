import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { EntryCard, EntryCardActions } from '../../components/primitives/EntryCard'

const webOrigin = 'https://nessie.works'
const appOrigin = 'https://app.nessie.works'

/** A shared program link carries only the request. A tenant link already names its team. */
export const programHandoffLocation = ({ origin, pathname, search }: Pick<Location, 'origin' | 'pathname' | 'search'>) => {
  if (pathname !== '/settings/security' || (origin !== webOrigin && origin !== appOrigin)) return null
  const params = new URLSearchParams(search)
  const request = params.get('authorize')
  if (!request || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(request) || params.has('browser')) return null
  const path = `${pathname}?authorize=${request}`
  return { launch: origin === webOrigin, appUrl: appOrigin + path, retryUrl: webOrigin + path, browserUrl: webOrigin + path + '&browser=1' }
}

export const ProgramAppHandoff = ({ launch, appUrl, retryUrl, browserUrl }: {
  launch: boolean; appUrl: string; retryUrl: string; browserUrl: string
}) => {
  const { t } = useTranslation('settings')
  const opened = useRef(false)
  useEffect(() => {
    if (!launch || opened.current) return
    opened.current = true
    window.location.assign(appUrl)
  }, [appUrl, launch])
  return <EntryCard>
    <h1 className="team-opening__name">{t(launch ? 'pairedAgents.openingApp' : 'pairedAgents.authorizeTitle')}</h1>
    <p className="team-opening__detail">{t('pairedAgents.reviewInApp')}</p>
    <EntryCardActions>
      <a className="admin-button admin-button-primary" href={launch ? appUrl : retryUrl}>{t('pairedAgents.openApp')}</a>
      <a className="admin-button admin-button-secondary" href={browserUrl}>{t('pairedAgents.useBrowser')}</a>
    </EntryCardActions>
  </EntryCard>
}
