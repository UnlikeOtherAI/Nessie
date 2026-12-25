/**
 * Addresses that were published and are now part of another page. Each is
 * still written in every language, as a page that forwards the visitor and
 * search engines (`scripts/prerender.mjs`).
 */
export const movedPages: readonly { from: string; to: string }[] = [
  { from: '/development', to: '/software-factory' },
]

/**
 * Sections that left a page for a page of their own. An anchor never reaches
 * the server, so the page they left forwards the reader in the browser
 * (`moved-sections.tsx`). `from` is no longer a heading on its page.
 */
export const movedSections: readonly { from: string; to: string }[] = [
  { from: '/docs/clients#team-finance', to: '/docs/finance' },
  { from: '/docs/clients#finance-accounts', to: '/docs/finance-cash#accounts' },
  { from: '/docs/clients#finance-categories-and-tags', to: '/docs/finance-cash#categories-and-tags' },
  { from: '/docs/clients#finance-expense-receipts', to: '/docs/finance-cash#receipts' },
  { from: '/docs/clients#finance-receipt-matching', to: '/docs/finance-cash#receipt-matching' },
  { from: '/docs/clients#finance-transaction-templates', to: '/docs/finance-cash#templates' },
  { from: '/docs/clients#finance-scheduled-entries', to: '/docs/finance-cash#schedules' },
  { from: '/docs/clients#finance-bank-reconciliation', to: '/docs/finance-bank#import-statement' },
  { from: '/docs/clients#finance-supplier-bills', to: '/docs/finance-suppliers#supplier-bills' },
  { from: '/docs/clients#finance-invoices-and-credit-notes', to: '/docs/finance-invoicing#prepare-and-issue' },
  { from: '/docs/clients#finance-client-balance', to: '/docs/finance-invoicing#client-balance' },
  { from: '/docs/clients#finance-payments-and-disputes', to: '/docs/finance-invoicing#payments-received' },
  { from: '/docs/clients#finance-cash-reports', to: '/docs/finance-ledger#cash-reports' },
  { from: '/docs/clients#finance-accounting-statements', to: '/docs/finance-ledger#accounting-statements' },
  { from: '/docs/clients#finance-general-ledger', to: '/docs/finance-ledger#setup-books' },
  { from: '/docs/clients#finance-reporting', to: '/docs/finance-ledger#reporting-preferences' },
  { from: '/docs/clients#finance-payroll-setup', to: '/docs/finance-payroll#setup' },
  { from: '/docs/clients#finance-payroll', to: '/docs/finance-payroll#pay-runs' },
  { from: '/docs/clients#finance-payroll-time', to: '/docs/finance-payroll#time-and-absences' },
  { from: '/docs/clients#finance-payroll-import', to: '/docs/finance-payroll#import' },
  { from: '/docs/clients#finance-payroll-payslips', to: '/docs/finance-payroll#payslips' },
  { from: '/docs/clients#finance-payroll-details', to: '/docs/finance-payroll#my-details' },
]
