import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// The Finance guide for the general ledger, reports and month end. Checked
// against the admin's Finance screens and their en-GB labels.

const tags = linkTags({
  finance: '/docs/finance',
  financeAgents: '/docs/finance-agents',
  financeCash: '/docs/finance-cash',
  financeInvoicing: '/docs/finance-invoicing',
  financePayroll: '/docs/finance-payroll',
  financeSuppliers: '/docs/finance-suppliers',
})

const sections: GuideSectionSpec<keyof Catalogs['financeLedger'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'setup-books', key: 'setup' },
  { id: 'chart-of-accounts', key: 'accounts' },
  { id: 'journals', key: 'journals' },
  { id: 'source-review', key: 'sources' },
  { id: 'close-period', key: 'close' },
  { id: 'cash-reports', key: 'cashReports' },
  { id: 'accounting-statements', key: 'statements' },
  { id: 'month-end', key: 'monthEnd' },
  { id: 'accountant-export', key: 'export' },
  { id: 'reporting-preferences', key: 'reporting' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const FinanceLedgerGuidePage = () => (
  <GuideSections copy={useCopy('financeLedger')} sections={sections} tags={tags} />
)
