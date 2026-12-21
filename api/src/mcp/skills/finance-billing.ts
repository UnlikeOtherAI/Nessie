import type { SectionSkill } from './skill.js'

export const financeBillingSkill: SectionSkill = {
  id: 'finance-billing',
  section: 'finance-billing',
  title: 'Finance · Billing and invoicing',
  when: 'Manage Finance clients, invoices, credits, PDFs, settlements, disputes and issuer settings.',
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
    'business entity `entityId` ← nessie_finance_overview (`entities`)',
  ],
  rules: [
    'Saving a draft does not issue an invoice. Find draft actions here. Discard drafts with the delete runner.',
    'Each business entity has its own ledger, issuer and drafts. For a company other than the default, pass its `entityId` to nessie_finance_overview and to every draft tool.',
    'Review facts with nessie_finance_billing_review before requesting approval. Find the applicable proposal tool in the billing section.',
    'The person approves every issuance, evidence, mail, issuer, settlement, allocation, refund and dispute proposal in Finance.',
    'Previewing a ticket original (nessie_finance_draft_get with `mode` ticket_file) also needs `boards_read`; reading a mail attempt (nessie_finance_billing_review with `mode` mail_attempt) needs `mail_read`.',
  ],
  elsewhere: [
    { section: 'finance-cash', for: 'Finance overview, operation list and checking proposals' },
    { section: 'clients-crm', for: 'Creating or editing a client in DeepCRM' },
    { section: 'finance-reports', for: 'Receivables schedule and cash reports' },
  ],
  toolSetHash: '48545c26965dc106',
}
