import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// The cash book guide: accounts, transactions and reversals, categories,
// templates, schedules, receipts (lines, categories, matching, staff
// submissions) and the operation lookup. Checked against the admin's Finance
// screens and their en-GB labels.

/** The links a sentence on this page may carry, by tag. */
const tags = linkTags({
  finance: '/docs/finance',
  financeAgents: '/docs/finance-agents',
  financeBank: '/docs/finance-bank',
  financePayroll: '/docs/finance-payroll',
  financeSuppliers: '/docs/finance-suppliers',
})

const sections: GuideSectionSpec<keyof Catalogs['financeCash'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'accounts', key: 'accounts' },
  { id: 'record-transaction', key: 'record' },
  { id: 'reverse-transaction', key: 'reverse' },
  { id: 'categories-and-tags', key: 'categories' },
  { id: 'templates', key: 'templates' },
  { id: 'schedules', key: 'schedules' },
  { id: 'receipts', key: 'receipts' },
  { id: 'receipt-lines', key: 'lines', level: 3 },
  { id: 'receipt-category', key: 'suggest', level: 3 },
  { id: 'receipt-matching', key: 'matching' },
  { id: 'employee-receipts', key: 'employee' },
  { id: 'operation-lookup', key: 'lookup' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const FinanceCashGuidePage = () => (
  <GuideSections copy={useCopy('financeCash')} sections={sections} tags={tags} />
)
