import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/first-agent: create a first agent with the Agent Designer, add it to a
// channel and ask it for one thing. Detail lives in the agents and channels
// guides.

const tags = linkTags({
  access: '/docs/agents#access',
  billing: '/docs/billing',
  conversations: '/docs/agent-conversations#channels',
  instructions: '/docs/agents#instructions',
  respond: '/docs/channels#how-agents-respond',
  roles: '/docs/people#access-levels',
  scheduled: '/docs/scheduled-agent',
  settings: '/docs/channels#channel-settings',
  signIn: '/docs/people#sign-in',
})

type Keys = keyof Catalogs['firstAgentTutorial'] & string

const sections: GuideSectionSpec<Keys>[] = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'create-the-agent', key: 'create' },
  { id: 'add-it-to-a-channel', key: 'add' },
  { id: 'ask-it-for-something', key: 'ask' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
]

export const FirstAgentTutorialPage = () => (
  <GuideSections copy={useCopy('firstAgentTutorial')} sections={sections} tags={tags} />
)
