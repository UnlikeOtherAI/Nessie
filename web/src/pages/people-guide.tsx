// /docs/people: who is in the team you are working in, inviting someone, and —
// for the organisation's owners and admins — everyone in the organisation, on
// Admin › People. Words in the `peopleGuide` catalog; order and ids here
// (skills/product-docs/SKILL.md §3).
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections, type GuideSection } from './guide'

const sections: GuideSection[] = [
  { id: 'where-to-find-it', key: 'where' },
  { id: 'see-who-is-in-your-team', key: 'team' },
  { id: 'invite-someone', key: 'invite' },
  { id: 'everyone-in-the-organisation', key: 'organisation' },
  { id: 'show-inactive-people', key: 'inactive' },
  { id: 'words', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

const tags = linkTags({ billing: '/docs/billing#seats-and-invitations' })

export const PeopleGuidePage = () => {
  const copy = useCopy('peopleGuide')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
