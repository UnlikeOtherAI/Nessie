// /docs/people: who is in the team you are working in, inviting someone, and —
// for the organisation's owners and admins — everyone in the organisation, on
// Admin › People, and the Calendar: a person's own days, shifts, the team's
// time and calendars kept in Nessie (docs/standards/team-calendar.md,
// nessie-calendars.md);
// then supervised members, the guidance, hours and agents a
// team's admins set for one member, their alerts and the safeguarding rule
// (docs/standards/member-supervision.md, member-agent-rules.md,
// safeguarding-review.md). Words in the `peopleGuide` catalog; order and ids
// here (skills/product-docs/SKILL.md §3).
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections, type GuideSection } from './guide'

const sections: GuideSection[] = [
  { id: 'sign-in', key: 'signIn' },
  { id: 'sign-in-problems', key: 'signInProblems' },
  { id: 'custom-team-domain', key: 'enterprise' },
  { id: 'switch-teams', key: 'switchTeams' },
  { id: 'accept-an-invitation', key: 'acceptInvitation' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'see-who-is-in-your-team', key: 'team' },
  { id: 'invite-someone', key: 'invite' },
  { id: 'invitations-waiting-for-approval', key: 'approval' },
  {
    id: 'automatic-team-access',
    key: 'automaticAccess',
    subsections: [{ id: 'manage-automatic-access', key: 'manageAutomaticAccess' }],
  },
  { id: 'invite-a-guest', key: 'guests' },
  { id: 'everyone-in-the-organisation', key: 'organisation' },
  { id: 'access-levels', key: 'accessLevels' },
  { id: 'hand-over-ownership', key: 'handOver' },
  { id: 'show-inactive-people', key: 'inactive' },
  { id: 'team-not-connected', key: 'notConnected' },
  {
    figures: [{ height: 800, key: 'calendarMine', src: '/media/people/calendar-mine.webp', width: 1280 }],
    id: 'plan-your-days',
    key: 'calendarMine',
  },
  {
    figures: [{ height: 800, key: 'calendarShifts', src: '/media/people/calendar-shifts.webp', width: 1280 }],
    id: 'plan-shifts',
    key: 'calendarShifts',
  },
  {
    figures: [{ height: 552, key: 'calendar', src: '/media/people/team-calendar.webp', width: 1280 }],
    id: 'team-calendar',
    key: 'calendar',
  },
  {
    figures: [{ height: 596, key: 'nessieCalendars', src: '/media/people/team-calendar-nessie.webp', width: 1280 }],
    id: 'calendars-kept-in-nessie',
    key: 'nessieCalendars',
  },
  {
    id: 'supervised-members',
    key: 'supervised',
    subsections: [
      { id: 'mark-a-member-supervised', key: 'supervisedMark' },
      { id: 'invite-a-supervised-member', key: 'supervisedInvite' },
      { id: 'read-their-conversations', key: 'supervisedRead' },
      { id: 'what-a-supervised-member-cannot-do', key: 'supervisedLimits' },
    ],
  },
  {
    id: 'guidance-hours-and-agents',
    key: 'memberRules',
    subsections: [
      { id: 'guidance', key: 'guidance' },
      { id: 'hours', key: 'hours' },
      { id: 'agents-they-may-use', key: 'allowedAgents' },
    ],
  },
  { id: 'alerts-about-a-supervised-member', key: 'supervisionAlerts' },
  { id: 'safeguarding', key: 'safeguarding' },
  { id: 'words', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

const tags = linkTags({
  billing: '/docs/billing#seats-and-invitations',
  guests: '/docs/people#invite-a-guest',
  handOver: '/docs/people#hand-over-ownership',
  ownAddress: '/docs/teams-and-organisation#own-team-address',
  sessions: '/docs/security#sessions',
})

export const PeopleGuidePage = () => {
  const copy = useCopy('peopleGuide')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
