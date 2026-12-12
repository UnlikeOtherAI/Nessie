import type { SectionSkill } from './skill.js'

export const financeReportsSkill: SectionSkill = {
  id: 'finance-reports',
  section: 'finance-reports',
  title: 'Finance · Reports and FX',
  when: 'Read cash reports, frozen exports and receivables schedules; manage reporting settings and exchange rates.',
  scopes: { read: ['finance_read'], change: ['finance_read', 'finance_write'] },
  things: [
    'report export `exportId` ← nessie_finance_report_export',
    'invoice ledger `ledgerId` ← nessie_finance_overview',
  ],
  rules: [
    'Use nessie_finance_report_get with `mode` report for period cash reports, `mode` download for saved exports, and `mode` receivables_schedule for due-date buckets.',
    'Use nessie_finance_reporting_get to read settings/rates or pass `conversion` to preview a currency conversion.',
    'Use a new UUID `key` per change on nessie_finance_reporting_save and nessie_finance_report_export.',
  ],
  elsewhere: [
    { section: 'finance-cash', for: 'Finance overview and cash book movements' },
    { section: 'finance-ledger', for: 'General ledger accounting statements' },
  ],
  toolSetHash: '0000000000000000',
}
