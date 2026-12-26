import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/agent-approvals: an agent's own email is the action Nessie always asks
// about. Switch it on, approve one email, decline another and find both
// decisions in the audit log.

const tags = linkTags({
  audit: '/docs/security#audit-log',
  cards: '/docs/agent-conversations#approvals',
  customer: '/docs/first-customer',
  email: '/docs/agents#email',
  firstAgent: '/docs/first-agent',
  ownership: '/docs/agents#sharing',
  roles: '/docs/people#access-levels',
})

type Keys = keyof Catalogs['agentApprovalsTutorial'] & string

const sections: GuideSectionSpec<Keys>[] = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'let-the-agent-write-email', key: 'allow' },
  { id: 'approve-an-email', key: 'approve' },
  { id: 'decline-an-email', key: 'decline' },
  { id: 'find-your-decisions', key: 'history' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
]

export const AgentApprovalsTutorialPage = () => (
  <GuideSections copy={useCopy('agentApprovalsTutorial')} sections={sections} tags={tags} />
)
