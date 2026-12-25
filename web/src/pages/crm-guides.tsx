import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuidePicture, type GuideSectionSpec } from './guide-section'

// The Clients guides: the inbox, the CRM, the channels customers write on,
// newsletters and forms, and outreach with the Outbox. Each page is one area a
// person works in; the words live in its `docs…` catalog and were checked
// against the admin's Clients screens and their en-GB labels. The `/crm`
// article sells the same ground and links here.

const shot = (name: string, width: number, height: number, narrow?: GuidePicture): GuidePicture =>
  ({ height, narrow, src: `/media/crm/${name}.webp`, width })

/** A newsletter screen, 1280 by 900: the design store and the builder. */
const newsletterShot = (name: string): GuidePicture =>
  ({ height: 900, src: `/media/newsletters/${name}.webp`, width: 1280 })

/** A screen captured on a phone too: 390 by 844 at twice the density. */
const phone = (name: string): GuidePicture => shot(`${name}-phone`, 780, 1688)

/** The links a Clients guide sentence may carry, by tag. */
const tags = linkTags({
  api: '/docs/api',
  channels: '/docs/customer-channels',
  clients: '/docs/clients',
  connect: '/docs/connect',
  contactForms: '/docs/contact-forms',
  crm: '/docs/crm',
  emailAddresses: '/docs/email-addresses',
  financeAccounts: '/docs/clients#finance-accounts',
  financeCategories: '/docs/clients#finance-categories-and-tags',
  financeReceipts: '/docs/clients#finance-expense-receipts',
  financeReceiptMatching: '/docs/clients#finance-receipt-matching',
  financeSupplierBills: '/docs/clients#finance-supplier-bills',
  financeBank: '/docs/clients#finance-bank-reconciliation',
  financeTemplates: '/docs/clients#finance-transaction-templates',
  financeSchedules: '/docs/clients#finance-scheduled-entries',
  financeCashReports: '/docs/clients#finance-cash-reports',
  financeReporting: '/docs/clients#finance-reporting',
  financeInvoices: '/docs/clients#finance-invoices-and-credit-notes',
  financeClientBalance: '/docs/clients#finance-client-balance',
  financePayments: '/docs/clients#finance-payments-and-disputes',
  financePayrollSetup: '/docs/clients#finance-payroll-setup',
  financePayroll: '/docs/clients#finance-payroll',
  financePayrollTime: '/docs/clients#finance-payroll-time',
  financePayrollImport: '/docs/clients#finance-payroll-import',
  financePayrollPayslips: '/docs/clients#finance-payroll-payslips',
  financePayrollDetails: '/docs/clients#finance-payroll-details',
  phoneNumbers: '/docs/phone-numbers',
  publicDocument: '/docs/documents#share-a-document-by-link',
  hire: '/docs/agents#hire',
  lists: '/docs/crm#lists',
  newsletters: '/docs/newsletters',
  outreach: '/docs/outreach',
  salesAgent: '/docs/sales-agent',
  share: '/docs/customer-channels#share-with-team',
})

type Keys<N extends 'docsChannels' | 'docsClients' | 'docsCrm' | 'docsNewsletters' | 'docsOutreach'> =
  keyof Catalogs[N] & string

const clientsSections: GuideSectionSpec<Keys<'docsClients'>>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'sales-lifecycle', key: 'salesLifecycle' },
  { id: 'team-finance', key: 'teamFinance' },
  { id: 'finance-payroll-setup', key: 'financePayrollSetup', level: 3 },
  { id: 'finance-payroll', key: 'financePayroll', level: 3 },
  { id: 'finance-payroll-time', key: 'financePayrollTime', level: 3 },
  { id: 'finance-payroll-import', key: 'financePayrollImport', level: 3 },
  { id: 'finance-payroll-payslips', key: 'financePayrollPayslips', level: 3 },
  { id: 'finance-payroll-details', key: 'financePayrollDetails', level: 3 },
  { id: 'finance-general-ledger', key: 'financeGeneralLedger', level: 3 },
  { id: 'finance-accounts', key: 'financeAccounts', level: 3 },
  { id: 'finance-categories-and-tags', key: 'financeCategories', level: 3 },
  { id: 'finance-expense-receipts', key: 'financeReceipts', level: 3 },
  { id: 'finance-receipt-matching', key: 'financeReceiptMatching', level: 3 },
  { id: 'finance-supplier-bills', key: 'financeSupplierBills', level: 3 },
  { id: 'finance-bank-reconciliation', key: 'financeBank', level: 3 },
  { id: 'finance-transaction-templates', key: 'financeTemplates', level: 3 },
  { id: 'finance-scheduled-entries', key: 'financeSchedules', level: 3 },
  { id: 'finance-cash-reports', key: 'financeCashReports', level: 3 },
  { id: 'finance-accounting-statements', key: 'financeAccountingStatements', level: 3 },
  { id: 'finance-reporting', key: 'financeReporting', level: 3 },
  { id: 'finance-invoices-and-credit-notes', key: 'financeInvoices', level: 3 },
  { id: 'finance-client-balance', key: 'financeClientBalance', level: 3 },
  { id: 'finance-payments-and-disputes', key: 'financePayments', level: 3 },
  { id: 'before-you-start', key: 'before' },
  { id: 'dashboard', key: 'dashboard' },
  { id: 'calendars', key: 'calendars' },
  { id: 'find-a-conversation', key: 'findConversation' },
  { figure: shot('inbox-conversation', 1280, 800, phone('inbox-conversation')), id: 'answer-a-conversation', key: 'reply' },
  { id: 'message-a-customer-first', key: 'newMessage' },
  { id: 'reply-details', key: 'replyDetails' },
  { id: 'assign-a-conversation', key: 'assignment' },
  { id: 'agents-in-a-conversation', key: 'agents' },
  { id: 'review-agent-activity', key: 'activity' },
  { id: 'agent-records', key: 'records' },
  { id: 'approve-agent-proposals', key: 'approval' },
  { id: 'flagged-messages', key: 'flagged' },
  { id: 'write-an-email', key: 'email' },
  { id: 'translation', key: 'translate' },
  { id: 'name-your-sales-stages', key: 'salesStages' },
  { id: 'saved-replies', key: 'savedReplies' },
  { id: 'tasks', key: 'tasks' },
  { id: 'create-a-ticket', key: 'tickets' },
  { id: 'clients-on-phones', key: 'phones' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const ClientsGuidePage = () => (
  <GuideSections copy={useCopy('docsClients')} sections={clientsSections} tags={tags} />
)

const crmSections: GuideSectionSpec<Keys<'docsCrm'>>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { figure: shot('add-contacts', 1280, 800), id: 'add-contacts', key: 'add' },
  { id: 'import-a-spreadsheet', key: 'importSpreadsheet' },
  { id: 'people-list', key: 'peopleList' },
  { id: 'lists', key: 'lists' },
  { figure: shot('person-record', 1280, 800, phone('person-record')), id: 'person-record', key: 'record' },
  { id: 'watch-record-changes', key: 'watch' },
  { id: 'businesses-and-locations', key: 'businesses' },
  { id: 'record-an-affiliation', key: 'affiliations' },
  { id: 'record-directories', key: 'directories' },
  { id: 'recover-a-record-creation', key: 'createRecovery' },
  { id: 'tidy-records', key: 'tidy' },
  { id: 'merge-a-contact', key: 'mergeUnlinked' },
  { id: 'custom-fields', key: 'customFields' },
  { id: 'record-lifecycle-stages', key: 'crmStages' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const CrmGuidePage = () => (
  <GuideSections copy={useCopy('docsCrm')} sections={crmSections} tags={tags} />
)

const channelSections: GuideSectionSpec<Keys<'docsChannels'>>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'personal-or-team', key: 'audience' },
  { figure: shot('website-chat', 1280, 800), id: 'website-chat', key: 'websiteChat' },
  { id: 'facebook-and-instagram', key: 'meta' },
  { id: 'shared-email', key: 'email' },
  { id: 'mobile-number', key: 'sms' },
  { id: 'whatsapp', key: 'whatsapp' },
  { id: 'apple-messages-for-business', key: 'apple' },
  { id: 'recover-a-channel', key: 'recovery' },
  { id: 'share-with-team', key: 'share' },
  { id: 'manage-channels', key: 'manage' },
  { figure: shot('channel-agents', 1280, 800), id: 'who-answers', key: 'agents' },
  { id: 'channel-instructions', key: 'instructions' },
  { id: 'services', key: 'services' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const ChannelsGuidePage = () => (
  <GuideSections copy={useCopy('docsChannels')} sections={channelSections} tags={tags} />
)

const newsletterSections: GuideSectionSpec<Keys<'docsNewsletters'>>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { figure: newsletterShot('design-store'), id: 'start-from-a-design', key: 'designs' },
  { figure: newsletterShot('design-preview'), id: 'design-colours-and-fonts', key: 'designPreview', level: 3 },
  { id: 'newsletter-settings', key: 'settings' },
  { id: 'your-brand', key: 'brand' },
  { figure: newsletterShot('builder-blocks'), id: 'send-a-campaign', key: 'campaign' },
  { id: 'builder-blocks', key: 'blocks', level: 3 },
  { id: 'block-settings', key: 'blockSettings', level: 3 },
  { id: 'pictures', key: 'pictures', level: 3 },
  { id: 'resume-a-campaign', key: 'resume' },
  { figure: shot('newsletter-report', 1280, 800), id: 'campaign-report', key: 'report' },
  { id: 'follow-up', key: 'followUp' },
  { id: 'signup-forms', key: 'signup' },
  { id: 'new-subscriber-alerts', key: 'subscriberAlerts' },
  { id: 'contact-forms', key: 'contact' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const NewslettersGuidePage = () => (
  <GuideSections copy={useCopy('docsNewsletters')} sections={newsletterSections} tags={tags} />
)

const outreachSections: GuideSectionSpec<Keys<'docsOutreach'>>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { figure: shot('outreach-review', 1000, 1000), id: 'send-a-batch', key: 'batch' },
  { id: 'approve-an-agent-batch', key: 'approval' },
  { id: 'follow-a-batch', key: 'delivery' },
  { id: 'templates', key: 'templates' },
  { figure: shot('outbox', 1280, 800), id: 'outbox', key: 'outbox' },
  { id: 'prepare-a-follow-up', key: 'followUp' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const OutreachGuidePage = () => (
  <GuideSections copy={useCopy('docsOutreach')} sections={outreachSections} tags={tags} />
)
