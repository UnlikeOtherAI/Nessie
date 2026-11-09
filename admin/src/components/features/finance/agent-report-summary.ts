import { financeParagraph } from './finance-records'
import { agentFacts, agentText } from './agent-presentation-nodes'
import { ledgerAmount } from './ledger-model'
import type { FinanceReportSnapshot } from './report-model'
import type { MockNode } from './mock-types'

/** The question and attachment preview describe the very same immutable report. */
export const agentReportSummary = (report: FinanceReportSnapshot): MockNode[] => [
  agentFacts('agent-report-scope', [['period', `${report.scope.from}–${report.scope.to}`],
    ['currency', report.scope.currency], ['timezone', report.scope.timezone],
    ...report.scope.accountIds?.length ? [['accounts', report.scope.accountIds.join(', ')] as [string, string]] : [],
    ...report.scope.categories?.length ? [['categories', report.scope.categories.join(', ')] as [string, string]] : [],
    ...report.scope.tags?.length ? [['tags', report.scope.tags.join(', ')] as [string, string]] : []]),
  agentText('agent-report-basis', 'reportBasis'),
  agentText('agent-report-complete', report.totals.complete ? 'completeReport' : 'incompleteReport'),
  agentFacts('agent-report-totals', [
    ['income', `${ledgerAmount(report.totals.incomeMinor, report.scope.currency)} ${report.scope.currency}`],
    ['spending', `${ledgerAmount(report.totals.spendingMinor, report.scope.currency)} ${report.scope.currency}`],
    ['difference', `${ledgerAmount(report.totals.differenceMinor, report.scope.currency)} ${report.scope.currency}`]]),
  ...report.sources.filter(row => row.conversion).map(row => financeParagraph(`agent-report-rate-${row.movementId}`,
    `${row.payee} · ${row.originalAmount} ${row.currency} → ${ledgerAmount(row.convertedMinor!, report.scope.currency)}`
    + ` ${report.scope.currency} · ${row.conversion!.date} · 1 ${row.currency} = ${row.conversion!.rate}`
    + ` ${report.scope.currency} · ${row.conversion!.source}`)),
  ...report.sources.filter(row => row.exclusion).map(row => ({ id: `agent-report-exclusion-${row.movementId}`,
    component: 'paragraph', props: { textKey: `reports.${({ 'missing-rate': 'missingRate', 'invalid-amount': 'invalidAmount',
      'invalid-date': 'invalidDate', 'invalid-split': 'invalidSplit', transfer: 'transfer', adjustment: 'adjustment' })[row.exclusion!]}`,
    textValues: { name: row.payee, amount: `${row.originalAmount} ${row.currency}`, date: row.date,
      from: row.currency, to: report.scope.currency } } })),
]
