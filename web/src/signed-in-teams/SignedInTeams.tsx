import { SignedInTeamsList, type LandingTeam } from '@nessie/sign-in-surface'

import { useCopy } from '../i18n/catalog'
import { useLandingTeams } from './use-landing-teams'

/**
 * The "Your teams" list, above everything the page has to say.
 *
 * A visitor who is already signed in did not come to read the pitch — they came
 * to get back into their team, and the doorway has to be the first thing on the
 * page rather than something to scroll past. Renders nothing for an empty list,
 * which is what a signed-out visitor always gets, so the anonymous homepage has
 * no section, no placeholder and nothing that moves. The rows themselves are
 * the sign-in page's (`SignedInTeamsList`); this band titles them and lays them
 * out three across.
 */
export const SignedInTeamsSection = ({ teams }: { teams: readonly LandingTeam[] }) => {
  const copy = useCopy('signedInTeams')
  if (teams.length === 0) return null
  return (
    <section aria-labelledby="n-teams-title" className="n-teams">
      {/* The bar belongs to the content, not the section: it has to span the
          heading and the cards together and grow with them. */}
      <div className="n-teams-inner">
        <h2 className="n-teams-title" id="n-teams-title">{copy.title}</h2>
        <p className="n-teams-lede">{copy.lede}</p>
        <SignedInTeamsList className="n-teams-list" copy={copy} teams={teams} />
      </div>
    </section>
  )
}

/**
 * Reads the shared answer rather than asking again: the header needs the same
 * one, and two fetches would disagree for a moment and cost every anonymous
 * visitor a second credentialed request.
 */
export const SignedInTeams = () => {
  const { teams } = useLandingTeams()
  return <SignedInTeamsSection teams={teams} />
}
