import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/finance-agents: the one place for Finance approvals, plus Xero, the
// CFO agent, giving an agent figures and using Finance from a connected
// program. Checked against the proposal screens, the Xero connector, the CFO
// prompt and the paired Finance tools.

const tags = linkTags({
  approvals: '/docs/finance-agents#approvals',
  bank: '/docs/finance-bank',
  cash: '/docs/finance-cash',
  connect: '/docs/connect',
  finance: '/docs/finance',
  invoicing: '/docs/finance-invoicing',
  ledger: '/docs/finance-ledger',
  suppliers: '/docs/finance-suppliers',
})

const sections: GuideSectionSpec<keyof Catalogs['financeAgents'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'approvals', key: 'approvals' },
  { id: 'connect-xero', key: 'connectXero' },
  { id: 'books-ownership', key: 'books' },
  { id: 'cfo-agent', key: 'cfo' },
  { id: 'agent-files', key: 'files' },
  { id: 'connected-programs', key: 'programs' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const FinanceAgentsGuidePage = () => (
  <GuideSections copy={useCopy('financeAgents')} sections={sections} tags={tags} />
)
