import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-channel: a tutorial that creates a channel, adds two people,
// writes a message and a threaded reply, sends a direct message and starts a
// call.

const tags = linkTags({
  callAccount: '/docs/calls#connect-google-or-microsoft',
  callService: '/docs/calls#choose-the-call-service',
  calls: '/docs/calls',
  firstAgent: '/docs/first-agent',
  firstTeam: '/docs/first-team',
  pending: '/docs/people#see-who-is-in-your-team',
  respond: '/docs/channels#how-agents-respond',
  settings: '/docs/channels#channel-settings',
})

const sections = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'create-the-channel', key: 'create' },
  { id: 'add-your-colleagues', key: 'people' },
  { id: 'write-and-reply', key: 'talk' },
  { id: 'send-a-direct-message', key: 'direct' },
  { id: 'start-a-call', key: 'call' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
] as const

export const FirstChannelTutorialPage = () => {
  const copy = useCopy('firstChannelTutorial')
  return <GuideSections copy={copy} sections={sections} tags={tags} />
}
