import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-team: a tutorial that takes a new organisation owner from sign-up
// to a named team with two invited colleagues and their own profile set.

const tags = linkTags({
  approval: '/docs/people#invitations-waiting-for-approval',
  firstChannel: '/docs/first-channel',
  roles: '/docs/people#access-levels',
  seats: '/docs/billing#seats-and-invitations',
  signUp: '/docs/installation#get-started-with-nessie-cloud',
  teams: '/docs/teams-and-organisation',
  yourSettings: '/docs/your-settings',
})

const sections = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'name-your-team', key: 'name' },
  { id: 'invite-your-colleagues', key: 'invite' },
  { id: 'make-a-colleague-an-admin', key: 'admin' },
  { id: 'set-your-profile', key: 'profile' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
] as const

export const FirstTeamTutorialPage = () => {
  const copy = useCopy('firstTeamTutorial')
  return <GuideSections copy={copy} sections={sections} tags={tags} />
}
