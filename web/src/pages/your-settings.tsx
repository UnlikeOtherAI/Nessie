// /docs/your-settings: what is a person's own under Your settings — how they
// appear and the time zone they keep (docs/standards/person-settings.md), what their team sees of their
// calendar and what agents read of it (team-calendar.md, microsoft-calendar.md),
// an account that stops working (capability-health-alerts.md) and showing or
// editing an access key (docs/secret-management-spec.md). Words in the
// `yourSettings` catalog; order and ids here (skills/product-docs/SKILL.md §3).
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSection } from './guide'

const sections: GuideSection[] = [
  { id: 'where-to-find-it', key: 'where' },
  { id: 'how-you-appear', key: 'appear' },
  { id: 'profile-photo', key: 'photo' },
  { id: 'telephone-number', key: 'telephone' },
  { id: 'your-time-zone', key: 'timeZone' },
  {
    id: 'set-your-status',
    key: 'status',
    subsections: [{ id: 'status-schedule', key: 'statusSchedule' }],
  },
  { id: 'availability', key: 'availability' },
  { id: 'change-appearance', key: 'appearance' },
  {
    id: 'themes',
    key: 'themes',
    subsections: [{ id: 'upload-a-theme', key: 'customTheme' }],
  },
  { id: 'home-screen-widgets', key: 'homeWidgets' },
  { id: 'agent-portraits', key: 'portraits' },
  { id: 'arrange-navigation', key: 'navigation' },
  {
    id: 'notification-preferences',
    key: 'notifications',
    subsections: [
      { id: 'notification-kinds', key: 'notificationKinds' },
      { id: 'live-progress', key: 'liveProgress' },
      { id: 'supervision-alert-choices', key: 'supervisionChoices' },
    ],
  },
  { id: 'news-and-release-notes', key: 'news' },
  { id: 'mute-a-conversation', key: 'muteConversation' },
  {
    id: 'connected-accounts',
    key: 'accounts',
    subsections: [{ id: 'account-status', key: 'accountStatus' }],
  },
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
  { id: 'product-usage', key: 'usage' },
  { id: 'good-to-know', key: 'good' },
]

const tags = linkTags({
  browsers: '/docs/browsers',
  channels: '/docs/channels',
  computers: '/docs/executors',
  googleGuide: '/docs/google-workspace',
  kinds: '/docs/your-settings#notification-kinds',
  liveProgress: '/docs/agent-conversations#live-progress',
  localModels: '/docs/local-models',
  portraits: '/docs/your-settings#agent-portraits',
  security: '/docs/security',
  supervision: '/docs/people#alerts-about-a-supervised-member',
  teams: '/docs/teams-and-organisation',
  themes: '/docs/your-settings#themes',
})

export const YourSettingsPage = () => {
  const copy = useCopy('yourSettings')
  return (
    <>
      <p>{copy.intro}</p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
