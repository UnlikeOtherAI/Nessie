import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'

export const CrmTeamSelect = ({ teams, value, onChange, allowAll = false, disabled = false }: {
  teams: ReadonlyArray<{ id: string; name: string }>; value: string; onChange: (id: string) => void; allowAll?: boolean
  disabled?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  return <FormField label={t('settings.team')}><Select disabled={disabled}
    onChange={(event) => onChange(event.target.value)} value={value}>
    <option value="">{t(allowAll ? 'contacts.allTeams' : 'fields.chooseTeam')}</option>
    {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
  </Select></FormField>
}
