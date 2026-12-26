import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/scheduled-agent: put an existing agent on a schedule by asking it in a
// channel, check the saved trigger, run it once and find its runs. Detail lives
// in the automations guide.

const tags = linkTags({
  approvals: '/docs/agent-approvals',
  conversation: '/docs/agent-automations#from-a-conversation',
  firstAgent: '/docs/first-agent',
  history: '/docs/agent-automations#check-trigger-history',
  manage: '/docs/agent-automations#manage',
  roles: '/docs/people#access-levels',
  types: '/docs/agent-automations#types',
})

type Keys = keyof Catalogs['scheduledAgentTutorial'] & string

const sections: GuideSectionSpec<Keys>[] = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'ask-for-the-schedule', key: 'ask' },
  { id: 'check-what-was-saved', key: 'review' },
  { id: 'run-it-once', key: 'test' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
]

export const ScheduledAgentTutorialPage = () => (
  <GuideSections copy={useCopy('scheduledAgentTutorial')} sections={sections} tags={tags} />
)
