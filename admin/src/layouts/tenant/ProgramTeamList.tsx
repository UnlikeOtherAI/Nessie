import { useTranslation } from 'react-i18next'

import { IdentityTile } from '../../components/primitives/IdentityTile'
import { identityInitials } from '../../lib/identity-shape'
import { teamDirectoryImageUrl } from '../../lib/team-avatar'
import type { Team } from '../../lib/teams'

// UnlikeOtherAuthenticator's Auth/src/utils/team-icon.ts specifies this
// djb2 colour and two-letter fallback for products rendering its directory.
const avatarColour = (id: string): string => {
  let hash = 5381
  for (let i = 0; i < id.length; i++) hash = (hash * 33) ^ id.charCodeAt(i)
  return `hsl(${(hash >>> 0) % 360}, 55%, 45%)`
}

const initials = (name: string): string =>
  /\s/.test(name.trim()) ? identityInitials(name, '?') : name.trim().slice(0, 2).toUpperCase() || '?'

export const ProgramTeamList = ({ teams, disabled, onChoose }: {
  teams: readonly Team[]
  disabled: boolean
  onChoose: (teamId: string) => void
}) => {
  const { t } = useTranslation('settings')
  const groups = new Map<string, Team[]>()
  for (const team of teams) {
    const group = groups.get(team.organizationId)
    if (group) group.push(team)
    else groups.set(team.organizationId, [team])
  }
  return <div className="grid w-full min-w-0 gap-5 text-start">
    {Array.from(groups, ([orgId, group]) => {
      const orgName = group.find((team) => team.orgName)?.orgName
      const heading = groups.size > 1 && orgName
      return <section key={orgId} aria-label={orgName} className="grid min-w-0 gap-3">
        {heading && <h2 className="truncate text-xs font-semibold uppercase tracking-wider text-[var(--tx2)]">
          {orgName}
        </h2>}
        {group.map((team) => {
          const role = team.role && t(`people.${team.role}`)
          const subtitle = [!heading && orgName, role].filter(Boolean).join(' · ')
          return <button key={team.teamId} type="button" disabled={disabled} onClick={() => onChoose(team.teamId)}
            className={'flex w-full min-w-0 items-center gap-3 rounded-[var(--radius-md)] border border-[var(--line)] '
              + 'bg-[var(--panel)] p-3 text-start hover:border-[var(--accent)] focus-visible:outline-2 '
              + 'focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-60'}>
            <IdentityTile size={40} label="" imageUrl={teamDirectoryImageUrl(team.avatarImageUrl)}
              background={avatarColour(team.teamId)} color="white"
              fallback={{ kind: 'initials', text: initials(team.label) }} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-[var(--tx)]">{team.label}</span>
              {subtitle && <span className="block truncate text-xs text-[var(--tx2)]">{subtitle}</span>}
            </span>
          </button>
        })}
      </section>
    })}
  </div>
}
