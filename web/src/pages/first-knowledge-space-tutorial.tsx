import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-knowledge-space: one job, from an empty space to an agent that
// answers from what is in it. The detail lives in the Documents guide.

const tags = linkTags({
  ask: '/docs/documents#ask-an-agent',
  channel: '/docs/first-channel',
  firstAgent: '/docs/first-agent',
  firstTeam: '/docs/first-team',
  files: '/docs/documents#files',
  scheduled: '/docs/scheduled-agent',
  spaceSettings: '/docs/documents#space-settings',
  visibility: '/docs/documents#who-can-see-what',
  write: '/docs/documents#write-and-publish',
})

const sections = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'create-the-space', key: 'space' },
  { id: 'add-the-documents', key: 'documents' },
  { id: 'share-the-space', key: 'share' },
  { id: 'ask-your-agent', key: 'ask' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
] as const

export const FirstKnowledgeSpaceTutorialPage = () => (
  <GuideSections copy={useCopy('firstKnowledgeSpaceTutorial')} sections={sections} tags={tags} />
)
