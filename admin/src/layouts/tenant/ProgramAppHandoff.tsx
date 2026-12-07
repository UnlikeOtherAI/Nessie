import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { EntryCard, EntryCardActions } from '../../components/primitives/EntryCard'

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
