import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/task-sets: Batch jobs (docs/standards/task-sets.md) — creating a task
// set, its processor, input, output and receiver, running it, and what a
// stopped set means.

const tags = linkTags({
  documents: '/docs/documents',
  models: '/docs/local-models',
  workflows: '/docs/workflows',
})

type Key =
  | 'purpose' | 'where' | 'before' | 'create' | 'processor' | 'input' | 'manual'
  | 'output' | 'receiver' | 'run' | 'items' | 'attention' | 'words' | 'good'

const sections: readonly GuideSectionSpec<Key>[] = [
  { id: 'what-batch-jobs-are-for', key: 'purpose' },
  { id: 'where-to-find-them', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'create-a-task-set', key: 'create' },
  { id: 'choose-the-processor', key: 'processor', level: 3 },
  { id: 'choose-the-input', key: 'input', level: 3 },
  { id: 'add-items-yourself', key: 'manual', level: 3 },
  { id: 'choose-the-output', key: 'output', level: 3 },
  { id: 'hand-results-to-an-agent', key: 'receiver', level: 3 },
  { id: 'run-a-task-set', key: 'run' },
  { id: 'retry-or-skip-an-item', key: 'items' },
  { id: 'needs-attention', key: 'attention' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const TaskSetsGuidePage = () => (
  <GuideSections copy={useCopy('taskSetsGuide')} sections={sections} tags={tags} />
)
