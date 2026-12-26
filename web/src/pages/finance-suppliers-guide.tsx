import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// The suppliers guide: suppliers, bills, payments already made, credits,
// voiding and the unpaid list. Checked against the admin's Finance screens and
// their en-GB labels.

/** The links a sentence on this page may carry, by tag. */
const tags = linkTags({
  financeAgents: '/docs/finance-agents',
  financeCash: '/docs/finance-cash',
})

const sections: GuideSectionSpec<keyof Catalogs['financeSuppliers'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'suppliers', key: 'suppliers' },
  { id: 'supplier-bills', key: 'bills' },
  { id: 'credits-and-payments', key: 'payments' },
  { id: 'void-bill', key: 'void' },
  { id: 'unpaid-bills', key: 'unpaid' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const FinanceSuppliersGuidePage = () => (
  <GuideSections copy={useCopy('financeSuppliers')} sections={sections} tags={tags} />
)
