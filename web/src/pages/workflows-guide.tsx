import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/workflows: the workflows in Admin → Automations — drawing one in the
// designer (docs/standards/workflow-designer.md, workflow-classifier.md),
// testing, installing, triggering and fixing runs. The Dev workflow designer
// is covered by /docs/software-factory.

const tags = linkTags({
  agents: '/docs/agents',
  automations: '/docs/agent-automations',
  classify: '/docs/workflows#classify-a-step',
  factory: '/docs/software-factory',
  taskSets: '/docs/task-sets',
  triggers: '/docs/workflows#triggers-on-a-workflow',
})

type Key =
  | 'purpose' | 'where' | 'before' | 'draw' | 'kinds' | 'classify' | 'test'
  | 'install' | 'triggers' | 'failed' | 'transfer' | 'words' | 'good'

const sections: readonly GuideSectionSpec<Key>[] = [
  { id: 'what-workflows-are-for', key: 'purpose' },
  { id: 'where-to-find-them', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'draw-a-workflow', key: 'draw' },
  { id: 'step-kinds', key: 'kinds' },
  { id: 'classify-a-step', key: 'classify', level: 3 },
  { id: 'test-a-workflow', key: 'test' },
  { id: 'install-and-run', key: 'install' },
  { id: 'triggers-on-a-workflow', key: 'triggers' },
  { id: 'fix-a-failed-run', key: 'failed' },
  { id: 'export-and-import', key: 'transfer' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const WorkflowsGuidePage = () => (
  <GuideSections copy={useCopy('workflowsGuide')} sections={sections} tags={tags} />
)
