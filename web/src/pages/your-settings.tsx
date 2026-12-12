// /docs/your-settings: what is a person's own under Your settings — how they
// appear and the time zone they keep (docs/standards/person-settings.md), what their team sees of their
// calendar and what agents read of it (team-calendar.md, microsoft-calendar.md),
// an account that stops working (capability-health-alerts.md) and showing or
// editing an access key (docs/secret-management-spec.md). Words in the
// `yourSettings` catalog; order and ids here (skills/product-docs/SKILL.md §3).
import { useCopy } from '../i18n/catalog'
import { GuideSections, type GuideSection } from './guide'

const sections: GuideSection[] = [
  { id: 'where-to-find-it', key: 'where' },
  { id: 'how-you-appear', key: 'appear' },
  { id: 'your-time-zone', key: 'timeZone' },
  { id: 'change-appearance', key: 'appearance' },
  { id: 'arrange-navigation', key: 'navigation' },
  { id: 'notification-preferences', key: 'notifications' },
  { id: 'news-and-release-notes', key: 'news' },
  { id: 'mute-a-conversation', key: 'muteConversation' },
  {
    id: 'your-calendar',
    key: 'calendar',
    subsections: [
      { id: 'connect-a-microsoft-calendar', key: 'microsoft' },
      { id: 'what-agents-read', key: 'agents' },
    ],
  },
  { id: 'when-an-account-stops-working', key: 'health' },
  {
    id: 'access-keys',
    key: 'keys',
    subsections: [
      { id: 'show-or-copy-a-key', key: 'showKey' },
      { id: 'edit-a-key', key: 'editKey' },
    ],
  },
  { id: 'good-to-know', key: 'good' },
]

export const YourSettingsPage = () => {
  const copy = useCopy('yourSettings')
  return (
    <>
      <p>{copy.intro}</p>
      <GuideSections copy={copy} sections={sections} />
    </>
  )
}
