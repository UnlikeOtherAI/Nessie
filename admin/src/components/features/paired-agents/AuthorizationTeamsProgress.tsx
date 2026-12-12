import { useTranslation } from 'react-i18next'
import type { AgentAuthorizationProgress } from '../../../facades/agent-access/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { pendingTeamLabel } from './authorization-team-steps'
import { FormError } from '../../shared/FormActions'
import type { AuthorizationTeamsState } from './useAuthorizationTeamSteps'

/**
 * An approval adding its further teams: which are in, which are left, and —
 * when one could not be opened — why, so the person can go on without it.
 */
export const AuthorizationTeamsProgress = ({
  clientName,
  progress,
  state,
}: {
  clientName: string
  progress: AgentAuthorizationProgress
  state: AuthorizationTeamsState
}) => {
  const { me } = useAuthSession()
  const { t } = useTranslation('settings')
  return (
    <div className="grid gap-3 rounded-lg border border-[var(--bd)] p-3">
      <div className="text-sm font-medium text-[var(--tx)]">
        {t('pairedAgents.addingTeams', { client: clientName })}
      </div>
      <ul className="grid gap-1 text-sm">
        {progress.recorded.map((team) => (
          <li className="flex items-center gap-2 text-[color:var(--tx)]" key={team.id}>
            <span aria-hidden className="text-[color:var(--success-text)]">✓</span>
            {team.name}
            <span className="sr-only">{t('pairedAgents.teamAdded')}</span>
          </li>
        ))}
        {progress.remaining.map((team) => (
          <li className="flex items-center gap-2 text-[color:var(--tx3)]" key={team.teamRef}>
            <span aria-hidden>·</span>
            {pendingTeamLabel(me, team)}
            <span className="sr-only">{t('pairedAgents.teamWaiting')}</span>
          </li>
        ))}
      </ul>
      {state.kind === 'working' ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {state.team ? t('pairedAgents.openingTeam', { team: state.team }) : t('pairedAgents.connecting')}
        </p>
      ) : null}
      {state.kind === 'blocked' ? (
        <FormError>{state.message ?? t('pairedAgents.teamBlocked', { team: pendingTeamLabel(me, state.pending) })}</FormError>
      ) : null}
    </div>
  )
}
