import { useTranslation } from 'react-i18next'
import type { Team } from '../../../lib/teams'
import { Checkbox } from '../../primitives/Checkbox'

/**
 * Which teams the program works in. The current team is where the person is
 * standing and is always included; each other team of this organisation can
 * be added. The program acts in one team per call and never moves data from
 * one to another.
 */
export const AuthorizeProgramTeams = ({
  chosen,
  currentTeam,
  onChosenChange,
  teams,
}: {
  chosen: string[]
  currentTeam: string
  onChosenChange: (next: string[]) => void
  teams: Team[]
}) => {
  const { t } = useTranslation('settings')
  return (
    <div className="grid gap-2">
      <p className="text-xs uppercase tracking-wide text-[color:var(--tx3)]">
        {t('pairedAgents.teamsTitle')}
      </p>
      <Checkbox
        checked
        description={t('pairedAgents.currentTeam')}
        disabled
        label={currentTeam}
        onChange={() => undefined}
      />
      {teams.map((team) => (
        <Checkbox
          checked={chosen.includes(team.teamId)}
          key={team.teamId}
          label={team.label}
          onChange={(checked) => onChosenChange(checked
            ? [...chosen, team.teamId]
            : chosen.filter((teamId) => teamId !== team.teamId))}
        />
      ))}
      <p className="text-xs text-[color:var(--tx3)]">{t('pairedAgents.teamsDetail')}</p>
    </div>
  )
}
