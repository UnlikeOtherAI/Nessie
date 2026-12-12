import type { SectionSkill } from './skill.js'

export const financePayablesSkill: SectionSkill = {
  id: 'finance-payables',
  section: 'finance-payables',
  title: 'Finance · Supplier bills',
  when: 'Read supplier bills and eligible recorded debits, and propose bill, credit, payment, reversal or void changes.',
  scopes: { read: ['finance_read'], change: ['finance_read', 'finance_write'] },
  things: [
    'supplier `supplierId` ← nessie_finance_cash_list',
    'bill `billId` ← nessie_finance_payable_get',
  ],
  rules: [
    'Read supplier bills with nessie_finance_payable_get (`mode` bills) and eligible recorded debits with `mode` entries.',
    'Every supplier bill change is proposed with nessie_finance_payable_propose and decided by the person in Finance.',
    'Reuse the original key when retrying a proposal. Check its outcome with nessie_finance_proposal_get.',
  ],
  elsewhere: [
    { section: 'finance-cash', for: 'Suppliers list, cash book and proposal checks' },
    { section: 'finance-reports', for: 'Cash reports including payables' },
  ],
  toolSetHash: 'a0925ed8d5d4ff0b',
}
