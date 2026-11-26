import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'

export const AuthorizeProgramTeams = ({ all, currentTeam, onChange, selectedSummary }: {
  all: boolean; currentTeam: string; selectedSummary?: string; onChange: (value: boolean) => void
}) => {
  const { t } = useTranslation('settings')
  const detail = useId()
  const label = t('pairedAgents.allTeams')
  return <div>
    <Switch checked={all} describedBy={detail} label={label} onChange={onChange} rowContent={label} />
    <div aria-live="polite" id={detail}>
      {all ? <Notice size="sm" tone="warning">{t('pairedAgents.allTeamsWarning')}</Notice>
        : <p className="text-sm text-[color:var(--tx2)]">{selectedSummary ?? t('pairedAgents.singleTeam', { team: currentTeam })}</p>}
    </div>
  </div>
}
