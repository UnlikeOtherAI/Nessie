import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/finance-payroll: employers, roles, people, pay runs, hours, imports,
// corrections, payments, payslips, a person's own details and what Nessie
// calculates per country. Checked against the admin's payroll screens.

const tags = linkTags({
  finance: '/docs/finance',
  ledger: '/docs/finance-ledger',
  import: '/docs/finance-payroll#import',
})

const sections: GuideSectionSpec<keyof Catalogs['financePayroll'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'setup', key: 'setup' },
  { id: 'roles', key: 'roles' },
  { id: 'only-administrator', key: 'singleAdmin', level: 3 },
  { id: 'people', key: 'people' },
  { id: 'pay-runs', key: 'payRuns' },
  { id: 'time-and-absences', key: 'time' },
  { id: 'import', key: 'import' },
  { id: 'corrections', key: 'corrections' },
  { id: 'payments', key: 'payments' },
  { id: 'payslips', key: 'payslips' },
  { id: 'my-details', key: 'myDetails' },
  { id: 'country-rules', key: 'countryRules' },
  { id: 'accountant-papers', key: 'papers' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const FinancePayrollGuidePage = () => (
  <GuideSections copy={useCopy('financePayroll')} sections={sections} tags={tags} />
)
