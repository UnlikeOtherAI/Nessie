import type { SectionSkill } from './skill.js'

export const financeCashSkill: SectionSkill = {
  id: 'finance-cash',
  section: 'finance-cash',
  title: 'Finance · Cash and receipts',
  when: 'Read the Finance overview, cash book, receipts, bank statements, categories and proposals; prepare cash changes.',
  scopes: { read: ['finance_read'], change: ['finance_read', 'finance_write'] },
  things: [
    'invoice ledger `ledgerId` ← nessie_finance_overview',
    'receipt `receiptId`, movement `entryId` ← nessie_finance_cash_list',
    'proposal `proposalId` ← nessie_finance_cash_save',
    'operation `key` ← nessie_finance_operation_get',
  ],
  rules: [
    'Start with nessie_finance_overview. Finance covers one team at a time.',
    'nessie_finance_operation_list names each Finance operation’s tool or person handoff (`handoff` true).',
    'The person decides every proposal in Finance; a pending one has changed nothing. Check it with nessie_finance_proposal_get.',
    'Retry a keyed change with the same `key`, and verify lost responses with nessie_finance_operation_get.',
  ],
  elsewhere: [
    { section: 'finance-billing', for: 'Clients, invoice drafts, issued invoices, credits and settlements' },
    { section: 'finance-payables', for: 'Supplier bills and payable proposals' },
    { section: 'mail', for: 'Receipts and invoices received by mail (nessie_mail_send_to_finance)' },
  ],
  toolSetHash: '0000000000000000',
}
