import { entry, fin, group, openRow, own, type FinanceHelpPageContent } from './content'
import type { FinanceHelpPageId } from './pages'

const control = (name: string) => fin('ledger.' + name)
const posting = entry(control('post'), 'ledgerHelp.post', {
  date: control('effectiveDate'), description: control('memo'), line: control('addLine'),
  account: control('account'), side: control('side'),
})

type LedgerHelpPage = Extract<FinanceHelpPageId, 'ledger' | 'ledgerProposal' | 'ledgerAccount' | 'ledgerHistory' | 'ledgerSources' |
  'ledgerClose' | 'ledgerNewJournal' | 'ledgerJournal' | 'ledgerStatements' | 'ledgerStatementActivity'>

const statement = (name: string) => fin('ledgerStatements.' + name)

export const ledgerHelp: Record<LedgerHelpPage, FinanceHelpPageContent> = {
  ledger: { title: control('title'), summary: own('ledgerHelp.summary'), groups: [group('here', [
    entry(control('createBooks'), 'ledgerHelp.setup', { currency: control('currency'), date: control('opensOn') }),
    entry(control('proposals'), 'ledgerHelp.approvalsLink'),
    entry(control('accounts'), 'ledgerHelp.chart', { add: control('addAccount'), history: control('accountHistory') }),
    entry(control('history'), 'ledgerHelp.journals', { add: control('newJournal') }),
    entry(control('sources'), 'ledgerHelp.sourcesLink'),
    entry(control('close'), 'ledgerHelp.closeLink'),
  ])] },
  ledgerProposal: { title: control('proposals'), summary: own('ledgerHelp.approvalSummary'), groups: [group('here', [
    entry('channels:child.approvalGate.approve', 'ledgerHelp.approve'),
    entry('emailTriggerReplies:decline', 'ledgerHelp.decline'),
    entry(control('viewPosting'), 'ledgerHelp.viewSaved'),
    entry(fin('cash.retry'), 'ledgerHelp.approvalRetry'),
  ])] },
  ledgerAccount: { title: control('addAccount'), summary: own('ledgerHelp.accountSummary'), groups: [group('forms', [
    entry(control('addAccount'), 'ledgerHelp.account', {
      code: control('code'), name: control('name'), type: control('accountKind'),
    }),
  ])] },
  ledgerHistory: { title: control('history'), summary: own('ledgerHelp.historySummary'), groups: [group('here', [
    entry(control('viewJournal'), 'ledgerHelp.history', { older: 'common:pagination.next', first: 'common:pagination.previous' }),
    entry(control('newJournal'), 'ledgerHelp.create'),
  ])] },
  ledgerSources: { title: control('sources'), summary: own('ledgerHelp.sourcesSummary'), groups: [group('here', [
    entry(control('sourceType'), 'ledgerHelp.sourceType', { journal: control('viewJournal') }),
    entry(control('postedLater'), 'ledgerHelp.postedLater'),
    entry(control('reviewSource'), 'ledgerHelp.review', {
      settings: fin('reporting.settings'), counterpart: control('samePayment'), separate: control('keepSeparate'),
    }),
    entry(control('priorPeriodReason'), 'ledgerHelp.priorPeriod', { date: control('effectiveDate') }),
    posting,
  ])] },
  ledgerClose: { title: control('close'), summary: own('ledgerHelp.closeSummary'), groups: [group('here', [
    entry(fin('menu.reports'), 'ledgerHelp.beforeClose', { sources: control('sources') }),
    entry(control('acknowledgeCloseCoverage'), 'ledgerHelp.closeCoverage', { sources: control('sources') }),
    entry(control('closePeriod'), 'ledgerHelp.close', { date: control('closeThrough'), reason: control('reason') }),
  ])] },
  ledgerNewJournal: { title: control('newJournal'), summary: own('ledgerHelp.newSummary'), groups: [group('forms', [
    entry(control('journalKind'), 'ledgerHelp.journalKind'), posting,
  ])] },
  ledgerJournal: { title: control('viewJournal'), summary: own('ledgerHelp.journalSummary'), groups: [group('here', [
    entry(control('originalJournal'), 'ledgerHelp.original', { reversal: control('viewReversal') }),
    entry(control('reverseJournal'), 'ledgerHelp.reverse', { date: control('effectiveDate'), reason: control('reason') }),
  ])] },
  ledgerStatements: { title: statement('title'), summary: own('statementHelp.summary'), groups: [
    group('here', [
      entry(fin('cashReports.apply'), 'statementHelp.period', { from: fin('cash.from'), until: fin('cash.to') }),
      entry(statement('trial_balance'), 'statementHelp.trialBalance'),
      entry(statement('profit_and_loss'), 'statementHelp.profitAndLoss'),
      entry(statement('balance_sheet'), 'statementHelp.balanceSheet', {
        prior: statement('prior_earnings'), period: statement('period_earnings'),
      }),
      entry(statement('sources'), 'statementHelp.sources', {
        later: control('postedLater'), review: control('sources'),
      }),
    ]),
    group('export', [
      entry(statement('pin'), 'statementHelp.pin'),
      entry(fin('cashReports.csv'), 'statementHelp.download', { json: fin('cashReports.json') }),
    ]),
  ] },
  ledgerStatementActivity: { title: own('statementHelp.activityTitle'),
    summary: own('statementHelp.activitySummary'), groups: [group('here', [
      openRow('statementHelp.journal'),
      entry(statement('back'), 'statementHelp.back'),
      entry(fin('cash.retry'), 'statementHelp.retry'),
    ])] },
}
