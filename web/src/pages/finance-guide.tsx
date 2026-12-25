import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// The first Finance guide: the terms, who can use the books, the overview,
// business entities, phones and the list of the other Finance guides. Checked
// against the admin's Finance screens and their en-GB labels.

/** The links a sentence on this page may carry, by tag. */
const tags = linkTags({
  financeAgents: '/docs/finance-agents',
  financeBank: '/docs/finance-bank',
  financeCash: '/docs/finance-cash',
  financeCompliance: '/docs/finance-compliance',
  financeInvoicing: '/docs/finance-invoicing',
  financeLedger: '/docs/finance-ledger',
  financePayroll: '/docs/finance-payroll',
  financeSuppliers: '/docs/finance-suppliers',
})

const sections: GuideSectionSpec<keyof Catalogs['financeGuide'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'accept-terms', key: 'terms' },
  { id: 'access', key: 'access' },
  { id: 'overview', key: 'overview' },
  { id: 'business-entities', key: 'entities' },
  { id: 'phone', key: 'phone' },
  { id: 'page-assistant', key: 'assistant' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'finance-guides', key: 'guides' },
]

export const FinanceGuidePage = () => (
  <GuideSections copy={useCopy('financeGuide')} sections={sections} tags={tags} />
)
