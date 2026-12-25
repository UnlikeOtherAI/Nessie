import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/first-invoice: one UK sole trader that is not VAT registered, from the
// Finance terms to an issued, emailed invoice with its payment allocated.
// Checked against the admin's Finance screens, their en-GB labels and the
// native issuing rules.

const tags = linkTags({
  access: '/docs/finance#access',
  booksTutorial: '/docs/first-books',
  contacts: '/docs/crm#add-contacts',
  businesses: '/docs/crm#businesses-and-locations',
  countryRules: '/docs/finance-invoicing#invoicing-country-rules',
  credits: '/docs/finance-invoicing#credit-notes',
  email: '/docs/finance-invoicing#email-pdf',
  issue: '/docs/finance-invoicing#prepare-and-issue',
  mailboxes: '/docs/inbox#personal-and-team-mailboxes',
  overdue: '/docs/finance-invoicing#contractual-schedule',
  terms: '/docs/finance#accept-terms',
})

const sections: GuideSectionSpec<keyof Catalogs['firstInvoiceTutorial'] & string>[] = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'set-up-your-business', key: 'setUp' },
  { id: 'draft-the-invoice', key: 'draft' },
  { id: 'issue-and-send-it', key: 'issue' },
  { id: 'record-the-payment', key: 'payment' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
]

export const FirstInvoiceTutorialPage = () => (
  <GuideSections copy={useCopy('firstInvoiceTutorial')} sections={sections} tags={tags} />
)
