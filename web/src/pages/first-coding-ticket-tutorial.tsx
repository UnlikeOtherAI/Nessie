import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-coding-ticket: one ticket, coded by an agent in a T3 Code session
// that a person starts from the project's channel with Local apps, and reviewed
// as a pull request. Labels in bold are the admin's own.

const tags = linkTags({
  agent: '/docs/first-agent',
  channels: '/docs/channels',
  computer: '/docs/first-computer',
  computers: '/docs/executors#who-can-use-it',
  devTickets: '/docs/dev#ticket',
  factory: '/docs/software-factory#set-up-the-workflow',
  project: '/docs/first-project',
  repository: '/docs/agent-automations#repository',
  t3: '/docs/dev#what-t3-code-is',
  ticket: '/docs/boards#create-a-ticket',
  unattended: '/docs/development#unattended-ticket-work',
})

const sections = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'write-the-ticket', key: 'write' },
  { id: 'start-the-work', key: 'start' },
  { id: 'follow-the-session', key: 'follow' },
  { id: 'review-the-pull-request', key: 'review' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
] as const

export const FirstCodingTicketTutorialPage = () => (
  <GuideSections copy={useCopy('firstCodingTicketTutorial')} sections={sections} tags={tags} />
)
