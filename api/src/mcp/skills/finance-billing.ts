import type { SectionSkill } from './skill.js'

export const financeBillingSkill: SectionSkill = {
  id: 'finance-billing',
  section: 'finance-billing',
  title: 'Finance · Billing and invoicing',
  when: 'Manage Finance clients, invoice drafts, issued invoices, credits, PDFs, settlements, disputes and issuer settings.',
  scopes: {
    read: ['boards_read', 'clients_read', 'finance_read', 'mail_read'],
    change: ['clients_read', 'finance_read', 'finance_write'],
  },
  things: [
    'client `reference` ← nessie_finance_client_get',
    'invoice draft `draftId` ← nessie_finance_draft_list',
    'invoice or credit `documentId` ← nessie_finance_document_list',
    'settlement `settlementId` ← nessie_finance_settlement_get',
    'invoice ledger `ledgerId` ← nessie_finance_overview',
  ],
  rules: [
    'Drafts are intent only (nessie_finance_draft_write; delete uses the delete runner).',
    'Review facts with nessie_finance_billing_review before opening a proposal with nessie_finance_document_propose or nessie_finance_settlement_propose.',
    'The person approves every issuance, evidence, mail, issuer, settlement, allocation, refund and dispute proposal in Finance.',
    'Previewing a ticket original (nessie_finance_draft_get with `mode` ticket_file) also needs `boards_read`; reading a mail attempt (nessie_finance_billing_review with `mode` mail_attempt) needs `mail_read`.',
  ],
  elsewhere: [
    { section: 'finance-cash', for: 'Finance overview, operation list and checking proposals' },
    { section: 'clients-crm', for: 'Creating or editing a client in DeepCRM' },
    { section: 'finance-reports', for: 'Receivables schedule and cash reports' },
  ],
  toolSetHash: '0000000000000000',
}
