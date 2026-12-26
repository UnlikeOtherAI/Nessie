import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-workflow: one job, a two-step workflow drawn, tested, installed
// and run once. The detail lives in the Workflows guide.

const tags = linkTags({
  batch: '/docs/task-sets#what-batch-jobs-are-for',
  draw: '/docs/workflows#draw-a-workflow',
  failed: '/docs/workflows#fix-a-failed-run',
  firstAgent: '/docs/first-agent',
  firstChannel: '/docs/first-channel',
  install: '/docs/workflows#install-and-run',
  roles: '/docs/people#access-levels',
  scheduled: '/docs/scheduled-agent',
  sharing: '/docs/agents#sharing',
  triggers: '/docs/workflows#triggers-on-a-workflow',
})

const sections = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'draw-the-workflow', key: 'draw' },
  { id: 'test-it', key: 'test' },
  { id: 'run-it', key: 'run' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
] as const

export const FirstWorkflowTutorialPage = () => (
  <GuideSections copy={useCopy('firstWorkflowTutorial')} sections={sections} tags={tags} />
)
