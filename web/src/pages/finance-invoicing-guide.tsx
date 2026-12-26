import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// The Finance guide for invoicing and receivables: the issuer and number
// series, drafts, numbered documents, credit notes, payments received and what
// each client owes. Checked against the admin's Finance screens and their en-GB
// labels.

const tags = linkTags({
  crm: '/docs/crm',
  finance: '/docs/finance',
  financeAgents: '/docs/finance-agents',
})

const sections: GuideSectionSpec<keyof Catalogs['financeInvoicing'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'issuer-and-numbering', key: 'issuer' },
  { id: 'invoicing-country-rules', key: 'countryRules', level: 3 },
  { id: 'drafts', key: 'drafts' },
  { id: 'prepare-and-issue', key: 'issue' },
  { id: 'email-pdf', key: 'email' },
  { id: 'credit-notes', key: 'credits' },
  { id: 'payments-received', key: 'payments' },
  { id: 'disputes', key: 'disputes' },
  { id: 'client-balance', key: 'balance' },
  { id: 'contractual-schedule', key: 'schedule' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const FinanceInvoicingGuidePage = () => (
  <GuideSections copy={useCopy('financeInvoicing')} sections={sections} tags={tags} />
)
