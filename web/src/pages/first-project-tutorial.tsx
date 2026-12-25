import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/first-project: one job, from a new project to an agent working a ticket.
// The detail lives in the Projects, Boards and Agent automations guides.

const tags = linkTags({
  access: '/docs/agents#access',
  coding: '/docs/first-coding-ticket',
  columns: '/docs/boards#columns',
  firstAgent: '/docs/first-agent',
  knowledge: '/docs/first-knowledge-space',
  projectCreate: '/docs/projects#create-a-project',
  roles: '/docs/people#access-levels',
  sharing: '/docs/agents#sharing',
  started: '/docs/boards#when-an-agent-starts-work',
  trigger: '/docs/agent-automations#start-work-from-a-ticket',
})

const sections = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'make-the-project-and-board', key: 'project' },
  { id: 'add-three-tickets', key: 'tickets' },
  { id: 'set-up-the-agent', key: 'agent' },
  { id: 'hand-over-a-ticket', key: 'handover' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
] as const

export const FirstProjectTutorialPage = () => (
  <GuideSections copy={useCopy('firstProjectTutorial')} sections={sections} tags={tags} />
)
