import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections } from './guide-section'

// /docs/teams-and-organisation: how organisation, team and project fit
// together, and what owners and admins manage: the Overview, teams, the
// organisation's profile and theme, a team's own domain and deleting a team.

const tags = linkTags({
  billing: '/docs/billing',
  calls: '/docs/calls',
  install: '/docs/installation#get-started-with-nessie-cloud',
  people: '/docs/people',
  yourSettings: '/docs/your-settings',
})

const sections = [
  { id: 'how-it-fits-together', key: 'how' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'check-what-needs-a-decision', key: 'overview' },
  { id: 'create-a-team', key: 'create' },
  { id: 'rename-a-team', key: 'address' },
  { id: 'team-picture', key: 'picture' },
  { id: 'team-call-provider', key: 'calls' },
  { id: 'team-overrides', key: 'overrides' },
  { id: 'organisation-profile', key: 'profile' },
  { id: 'organisation-theme', key: 'theme' },
  { id: 'own-team-address', key: 'ownAddress' },
  { id: 'delete-a-team', key: 'delete' },
  { id: 'after-a-team-is-archived', key: 'archived' },
  { id: 'words', key: 'words' },
] as const

export const TeamsGuidePage = () => {
  const copy = useCopy('teamsGuide')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
