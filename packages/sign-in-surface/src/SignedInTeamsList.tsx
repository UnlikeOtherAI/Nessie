import { faChevronRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'

import type { LandingTeam } from './landing-teams'

export type SignedInTeamsCopy = {
  /** The pill on the team the session is on right now. */
  current: string
  /** Under a team that has no address to open. */
  addressUnavailable: string
  /** The same, as the row's tooltip. */
  noAddressTitle: string
}

const initialsOf = (label: string): string =>
  label
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('') || '?'

const TeamAvatar = ({ team }: { team: LandingTeam }) => {
  const [failed, setFailed] = useState(false)
  if (team.avatarImageUrl && !failed) {
    return (
      <img
        alt=""
        className="signin-team-avatar"
        height={40}
        onError={() => setFailed(true)}
        src={team.avatarImageUrl}
        width={40}
      />
    )
  }
  return (
    <span aria-hidden="true" className="signin-team-avatar signin-team-avatar-initials">
      {initialsOf(team.label)}
    </span>
  )
}

/**
 * The teams this browser is signed into, one row each: the homepage's "You're
 * signed in" band and the sign-in page's right-hand list are this component.
 * A row opens its team through `entryHref`, never a bare team address; a team
 * with no address stays listed, unlinked, and says so. The host lays the rows
 * out (`className`) and titles the list.
 */
export const SignedInTeamsList = ({ className, copy, teams }: {
  className?: string
  copy: SignedInTeamsCopy
  teams: readonly LandingTeam[]
}) => (
  <ul className={className ? `signin-teams ${className}` : 'signin-teams'}>
    {teams.map((team, index) => (
      <li key={`${team.href}-${team.label}-${index}`}>
        <a
          aria-current={team.active ? 'true' : undefined}
          aria-disabled={team.entryHref === null || undefined}
          className={team.active ? 'signin-team signin-team-active' : 'signin-team'}
          href={team.entryHref ?? undefined}
          title={team.href === null ? copy.noAddressTitle : undefined}
        >
          <TeamAvatar team={team} />
          <span className="signin-team-text">
            <span className="signin-team-label">{team.label}</span>
            {team.orgName ? <span className="signin-team-org">{team.orgName}</span> : null}
            {team.entryHref === null ? <span className="signin-team-org">{copy.addressUnavailable}</span> : null}
          </span>
          {team.active ? <span className="signin-team-current">{copy.current}</span> : null}
          {team.entryHref
            ? <FontAwesomeIcon aria-hidden="true" className="signin-team-chevron" icon={faChevronRight} />
            : null}
        </a>
      </li>
    ))}
  </ul>
)
