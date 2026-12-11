import type { SectionSkill } from './skill.js'

export const financeSkill: SectionSkill = {
  id: 'finance',
  section: 'finance',
  title: 'Finance',
  when: 'Read cash books, bills, invoices and ledgers; prepare records and proposals a person reviews in Finance.',
  scopes: {
    read: ['boards_read', 'clients_read', 'finance_read', 'mail_read'],
    change: ['clients_read', 'finance_read', 'finance_write'],
  },
  things: [
    'invoice ledger `ledgerId` ← nessie_finance_overview',
    'receipt `receiptId`, movement `entryId` ← nessie_finance_cash_list',
    'invoice draft `draftId` ← nessie_finance_draft_list',
    'invoice or credit `documentId` ← nessie_finance_document_list',
    'settlement `settlementId` ← nessie_finance_settlement_list',
    'proposal `proposalId` ← nessie_finance_payable_propose, nessie_finance_ledger_propose',
    'report export `exportId` ← nessie_finance_report_export',
    'client `reference` ← nessie_finance_client_search',
  ],
  rules: [
    'Start with nessie_finance_overview. Finance covers one team at a time.',
    'nessie_finance_operation_list says for each Finance change whether a program saves it, with which tool, or '
      + 'the person completes it; nessie_finance_handoff_get gives the page where the person does.',
    'The person decides every proposal in Finance; a pending one has changed nothing. Read it with '
      + 'nessie_finance_proposal_get.',
    'Retry a change with the same `key`. After a lost answer nessie_finance_change_get says whether a keyed '
      + 'change committed; uncommitted is not a refusal.',
    'nessie_finance_books_get takes the `connectionId` the person reads in Apps › Xero › Overview.',
  ],
  elsewhere: [
    { section: 'clients-people', for: 'Creating or changing a client in the CRM' },
    { section: 'mail', for: 'Receipts and invoices received by mail (nessie_mail_send_to_finance)' },
  ],
  toolSetHash: 'b401466cc76f6ada',
}
