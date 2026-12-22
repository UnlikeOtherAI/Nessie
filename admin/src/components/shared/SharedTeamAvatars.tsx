import { useTranslation } from 'react-i18next'
import type { ProjectSharedTeam } from '@nessie/schemas'

import { teamsFromMe } from '../../lib/teams'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { TeamAvatar } from './TeamAvatar'

type SharedTeamAvatarsProps = {
  className?: string
  /** `with`: the teams a project's boards are shared with. `from`: the team a received board belongs to. */
  direction?: 'with' | 'from'
  /** Rendered edge length in pixels: 16 beside a menu row's name, 20 in a list or header. */
  size?: number
  teams: readonly ProjectSharedTeam[] | undefined
}

const SHOWN = 3

/**
 * The small pictures of the other teams something is shared with
 * (docs/standards/ticket-numbers-and-dependencies.md → "Shared projects"):
 * beside a project's name in every list, menu and header. Nothing is drawn
 * for a project that is shared with nobody. A team is named only from the
 * reader's own teams, so one they are not in is "another team".
 */
export const SharedTeamAvatars = ({ className = '', direction = 'with', size = 20, teams }: SharedTeamAvatarsProps) => {
  const { t } = useTranslation('projects')
  const { me, token } = useAuthSession()
  if (!teams?.length) return null
  const labels = new Map(teamsFromMe(me).map((team) => [team.teamId, team.label]))
  const known = teams.flatMap((team) => labels.get(team.externalTeamId) ?? [])
  const unknown = teams.length - known.length
  const names = [...known, ...(unknown > 0 ? [t('sharedTeams.others', { count: unknown })] : [])].join(', ')
  const label = t(direction === 'from' ? 'sharedTeams.from' : 'sharedTeams.with', { teams: names })
  const hidden = teams.length - SHOWN
  return (
    <span
      aria-label={label}
      className={`inline-flex shrink-0 items-center gap-1 ${className}`}
      data-shared-teams={teams.length}
      role="img"
      title={label}
    >
      {teams.slice(0, SHOWN).map((team) => (
        <TeamAvatar
          directoryImageFirst
          imageUrl={team.avatarImageUrl ?? undefined}
          key={team.externalTeamId}
          label={labels.get(team.externalTeamId) ?? ''}
          size={size}
          teamId={null}
          token={token}
        />
      ))}
      {hidden > 0 ? <span className="text-xs text-[color:var(--tx3)]">+{hidden}</span> : null}
    </span>
  )
}
