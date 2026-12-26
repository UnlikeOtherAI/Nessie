import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-computer: one computer, from installing Nessie Computer to an
// agent writing a draft file on it. Labels in bold are the admin's own.

const tags = linkTags({
  activity: '/docs/executors#see-what-a-computer-has-done',
  agent: '/docs/first-agent',
  codingTicket: '/docs/first-coding-ticket',
  computers: '/docs/executors#find-your-computers',
  connect: '/docs/executor-setup#connect-a-team',
  mac: '/docs/executor-setup#macos',
  offline: '/docs/executor-setup#connection-recovery',
  operations: '/docs/executors#operations',
  ownModel: '/docs/own-ai-model',
  whoCanUse: '/docs/executors#who-can-use-it',
  windows: '/docs/executor-setup#windows',
})

const sections = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'install-and-connect', key: 'connect' },
  { id: 'let-an-agent-use-it', key: 'allow' },
  { id: 'ask-the-agent', key: 'ask' },
  { id: 'see-what-it-did', key: 'see' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
] as const

export const FirstComputerTutorialPage = () => (
  <GuideSections copy={useCopy('firstComputerTutorial')} sections={sections} tags={tags} />
)
