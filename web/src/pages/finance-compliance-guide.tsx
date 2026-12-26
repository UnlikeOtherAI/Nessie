import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/finance-compliance: filing deadlines and their reminders, national
// register monitoring and the per-country reference of filings. Checked
// against the admin's Compliance & registers screen and its services.

const tags = linkTags({
  finance: '/docs/finance',
  ledger: '/docs/finance-ledger',
})

const sections: GuideSectionSpec<keyof Catalogs['financeCompliance'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'deadlines', key: 'deadlines' },
  { id: 'add-a-deadline', key: 'add', level: 3 },
  { id: 'adjust-or-submit', key: 'adjust', level: 3 },
  { id: 'reminders', key: 'reminders', level: 3 },
  { id: 'registers', key: 'registers' },
  { id: 'register-changes', key: 'changes', level: 3 },
  { id: 'country-exports', key: 'catalogue' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const FinanceComplianceGuidePage = () => (
  <GuideSections copy={useCopy('financeCompliance')} sections={sections} tags={tags} />
)
