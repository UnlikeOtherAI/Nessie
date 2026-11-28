import { entry, fin, group, own, searchEntry, type FinanceHelpPageContent } from './content'
import type { FinanceHelpPageId } from './pages'

const importAction = fin('cash.action.import')
const matchAction = fin('cash.action.match')
const importFields = {
  account: fin('cash.account'), endDate: fin('bank.endDate'), closing: fin('bank.closingAmount'),
  file: fin('bank.file'), paste: fin('bank.usePaste'), review: fin('bank.review'), save: fin('bank.saveImport'),
}
const csv = entry(own('terms.csv'), 'bank.csv')
const matchLine = entry(fin('bank.unmatched'), 'reconciliation.unmatched', { candidates: fin('bank.candidates'),
  match: matchAction, combine: fin('bank.combine'), transactions: fin('bank.viewTransactionList') })
const combineLine = entry(fin('bank.combine'), 'statementLine.combine', { confirm: fin('bank.matchSelected') })
const closeStatement = entry(fin('bank.statements'), 'reconciliation.statements', { close: fin('bank.action.close'),
  difference: fin('bank.difference') })

type BankHelpPage = Extract<FinanceHelpPageId, 'bankConnections' | 'reconciliation' | 'statementImport' | 'statementLine' | 'statement'>

export const bankHelp: Record<BankHelpPage, FinanceHelpPageContent> = {
  bankConnections: { title: fin('bankSettings.tabs.banks'), summary: fin('bankSettings.intro'), groups: [
    group('reconcile', [{ term: fin('bankSettings.start.plaid'), text: fin('bankSettings.instructions'), labels: {} },
      { term: fin('bankSettings.start.saltedge'), text: fin('bankSettings.detail.saltedge'), labels: {} },
      { term: fin('bankSettings.disconnect'), text: fin('bankSettings.confirm'), labels: {} }]),
  ] },
  reconciliation: { title: fin('cash.reconciliation'), summary: own('reconciliation.summary'), groups: [
    group('upload', [entry(importAction, 'reconciliation.import', importFields), csv]),
    group('reconcile', [
      matchLine,
      combineLine,
      entry(fin('bank.matched'), 'reconciliation.matched', { view: fin('bank.viewTransaction'),
        unmatch: fin('cash.action.unmatch'), statements: fin('bank.statements'), reopen: fin('bank.action.reopen'),
        order: fin('bank.reopenOrder') }),
      closeStatement,
      searchEntry,
    ]),
  ] },
  statementImport: { title: importAction, summary: own('statementImport.summary'), groups: [
    group('upload', [
      entry(fin('cash.account'), 'statementImport.account'),
      entry(fin('bank.endDate'), 'statementImport.endDate'),
      entry(fin('bank.closingAmount'), 'statementImport.closing'),
      entry(fin('bank.file'), 'statementImport.file', { paste: fin('bank.usePaste') }),
      entry(fin('bank.review'), 'statementImport.review', { new: fin('bank.new'), duplicate: fin('bank.duplicate') }),
      entry(fin('bank.saveImport'), 'statementImport.save', { review: fin('bank.review') }),
      csv,
    ]),
    group('reconcile', [matchLine, closeStatement]),
  ] },
  statementLine: { title: fin('bank.line'), summary: own('statementLine.summary'), groups: [group('reconcile', [
    entry(fin('bank.candidates'), 'statementLine.candidates', { match: matchAction }),
    entry(fin('bank.findTransaction'), 'statementLine.find'),
    combineLine,
    entry(fin('bank.viewTransactionList'), 'statementLine.missing', { combine: fin('bank.combine') }),
    entry(fin('bank.matchSelected'), 'statementLine.groupRequest', { before: fin('bankHistory.before'),
      after: fin('bankHistory.after'), confirm: fin('bank.matchSelected'), decline: 'emailTriggerReplies:decline' }),
    entry(fin('cash.action.unmatch'), 'statementLine.unmatch', { statements: fin('bank.statements'),
      reopen: fin('bank.action.reopen'), order: fin('bank.reopenOrder') }),
    entry(fin('bank.statement'), 'statementLine.statement'),
  ])] },
  statement: { title: fin('bank.statement'), summary: own('statement.summary'), groups: [group('reconcile', [
    entry(fin('bank.position'), 'statement.balance', { difference: fin('bank.difference') }),
    entry(fin('bank.action.close'), 'statement.close'),
    entry(fin('bank.action.correct'), 'statement.correct'),
    entry(fin('bank.action.reopen'), 'statement.reopen', { order: fin('bank.reopenOrder') }),
    entry(fin('bank.statementLines.unmatched'), 'statement.lines'),
    entry(fin('bank.download'), 'statement.download'),
  ])] },
}
