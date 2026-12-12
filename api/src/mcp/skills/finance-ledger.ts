import type { SectionSkill } from './skill.js'

export const financeLedgerSkill: SectionSkill = {
  id: 'finance-ledger',
  section: 'finance-ledger',
  title: 'Finance · General ledger and books',
  when: 'Read the general ledger, accounting statements and invoice ledger events; propose journals, closes and Xero ownership.',
  scopes: { read: ['finance_read'], change: ['finance_read', 'finance_write'] },
  things: [
    'journal `id`, account `accountId` ← nessie_finance_ledger_get',
  ],
  rules: [
    'Read a statement via nessie_finance_ledger_get (`kind` statement) to obtain `bookId` and `throughSequence` before account_activity or statement_download.',
    'Use `kind` native_events on nessie_finance_ledger_get to stream recorded invoice ledger events.',
    'nessie_finance_books_get takes the `connectionId` the person reads in Apps › Xero › Overview.',
    'All general ledger and Xero books ownership changes are proposed and decided by the person in Finance.',
  ],
  elsewhere: [
    { section: 'finance-cash', for: 'Finance overview and checking proposals' },
    { section: 'finance-reports', for: 'Cash reports and reporting settings' },
  ],
  toolSetHash: '0000000000000000',
}
