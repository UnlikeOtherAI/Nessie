import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'

export const AuthorizeProgramTeams = ({
  all, currentTeam, onChange, otherTeamCount = 0, selectedSummary, showHeading = true,
}: {
  all: boolean
  currentTeam: string
  otherTeamCount?: number
  selectedSummary?: string
  showHeading?: boolean
  onChange: (value: boolean) => void
}) => {
  const { t } = useTranslation('settings')
  const detail = useId()
  const label = t('pairedAgents.allTeams')
  return <div className={showHeading ? 'grid gap-2 border-t border-[var(--bd)] pt-3' : 'grid gap-2'}>
    {showHeading ? <div className="text-sm font-medium text-[var(--tx)]">{t('pairedAgents.teamsTitle')}</div> : null}
    <Switch checked={all} describedBy={detail} label={label} onChange={onChange} rowContent={label} />
    <div aria-live="polite" className="grid gap-1" id={detail}>
      {all ? <Notice size="sm" tone="warning">{t('pairedAgents.allTeamsWarning')}</Notice>
        : <>
          <p className="text-sm text-[color:var(--tx2)]">{selectedSummary ?? t('pairedAgents.singleTeam', { team: currentTeam })}</p>
          {otherTeamCount > 0 ? <p className="text-xs text-[color:var(--tx3)]">
            {t('pairedAgents.otherTeamsExcluded', { count: otherTeamCount })}
          </p> : null}
        </>}
    </div>
  </div>
}
