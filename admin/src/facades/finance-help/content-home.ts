import { actions, delivery, documents, entry, fin, group, openRow, own, settlements, summaryKey,
  type FinanceHelpPageContent } from './content'
import type { FinanceHelpPageId } from './pages'

type HomeHelpPage = Extract<FinanceHelpPageId, 'home' | 'clients' | 'client' | 'drafts' | 'draft' | 'unknown'>

/**
 * Where each common Finance task lives, as control names a person can follow
 * from any page. Home shows it; the page assistant gets it on every page.
 */
export const financeTaskMap = group('where', [
  entry(own('map.upload'), 'map.uploadWhere', { reconciliation: fin('cash.reconciliation'),
    action: fin('cash.action.import') }),
  entry(own('map.reconcile'), 'map.reconcileWhere', { reconciliation: fin('cash.reconciliation'),
    unmatched: fin('bank.unmatched'), statements: fin('bank.statements') }),
  entry(own('map.unmatch'), 'map.unmatchWhere', { reconciliation: fin('cash.reconciliation'),
    matched: fin('bank.matched'), unmatch: fin('cash.action.unmatch'), statements: fin('bank.statements'),
    reopen: fin('bank.action.reopen'), order: fin('bank.reopenOrder') }),
  entry(own('map.categorise'), 'map.categoriseWhere', { transactions: fin('menu.transactions'),
    edit: fin('cashLabels.edit'), save: fin('cashLabels.saveClassification') }),
  entry(own('map.money'), 'map.moneyWhere', { transactions: fin('menu.transactions'),
    entry: fin('cash.action.entry'), transfer: fin('cash.action.transfer') }),
  entry(own('map.expense'), 'map.expenseWhere', { receipts: fin('menu.receipts'),
    add: fin('cash.action.receipt'), post: fin('cash.action.postReceipt') }),
  entry(fin('cash.receiptCategory.title'), 'receipt.categoryWhere', {
    receipts: fin('menu.receipts'), category: fin('cash.receiptCategory.title'),
    suggest: fin('cash.receiptCategory.suggest'), save: fin('cash.receiptCategory.save'),
  }),
  entry(own('map.supplier'), 'map.supplierWhere', { suppliers: fin('menu.suppliers'),
    bill: fin('payables.bill'), payment: fin('payables.payment') }),
  entry(own('map.repeat'), 'map.repeatWhere', { schedules: fin('menu.schedules'),
    templates: fin('menu.templates'), transactions: fin('menu.transactions') }),
  entry(own('map.invoice'), 'map.invoiceWhere', { issuer: summaryKey('issuer'), drafts: fin('drafts.title'),
    add: fin('drafts.new'), review: actions('reviewInvoice') }),
  entry(own('map.receivable'), 'map.receivableWhere', { invoices: summaryKey('invoices'),
    due: documents('invoice.due'), outstanding: summaryKey('outstanding') }),
  entry(own('map.payment'), 'map.paymentWhere', { settlements: summaryKey('settlements'),
    record: settlements('actions.settlement.record'), allocate: settlements('actions.allocation.create'),
    invoice: settlements('chooseInvoice'), amount: settlements('fields.amount'),
    review: settlements('review'), confirm: settlements('confirm') }),
  entry(own('map.export'), 'map.exportWhere', { reports: fin('menu.reports'),
    apply: fin('cashReports.apply'), freeze: fin('cashReports.freezeExport'), csv: fin('cashReports.csv'), json: fin('cashReports.json') }),
  entry(fin('ledger.title'), 'ledgerHelp.where', { ledger: fin('ledger.title'), sources: fin('ledger.sources'),
    history: fin('ledger.history'), approvals: fin('ledger.proposals') }),
  entry(fin('ledgerStatements.title'), 'statementHelp.where', { reports: fin('menu.reports'),
    statements: fin('ledgerStatements.title') }),
  entry(own('map.pdf'), 'map.pdfWhere', { invoices: summaryKey('invoices'), pdf: documents('artifacts.pdf'),
    preparations: actions('preparation.inventory'), download: actions('preparation.downloadPdf'),
    email: delivery('open') }),
  entry(own('map.settings'), 'map.settingsWhere', { preferences: fin('menu.preferences') }),
])

export const homeHelp: Record<HomeHelpPage, FinanceHelpPageContent> = {
  home: { title: summaryKey('title'), summary: own('home.summary'), groups: [
    group('here', [
      entry(fin('cashReports.cashBalances'), 'home.balances', { reports: fin('menu.reports') }),
      entry(summaryKey('records'), 'home.records', { issuer: summaryKey('issuer'),
        invoices: summaryKey('invoices'), credits: summaryKey('credits'),
        settlements: summaryKey('settlements') }),
      entry(summaryKey('outstanding'), 'home.outstanding'),
      entry(summaryKey('more'), 'home.more', { drafts: summaryKey('drafts'), clients: summaryKey('clients') }),
    ]),
    financeTaskMap,
  ] },
  clients: { title: summaryKey('clients'), summary: own('clients.summary'), groups: [group('here', [
    entry(fin('live.recordType'), 'clients.type', { businesses: fin('live.roles.business'),
      people: fin('live.roles.person') }),
    entry(fin('live.searchClients'), 'clients.search'),
    openRow('clients.open'),
  ])] },
  client: { title: fin('live.clientFinance'), summary: own('client.summary'), groups: [group('here', [
    entry(fin('drafts.clientDrafts'), 'client.drafts'),
    entry(summaryKey('records'), 'client.records'),
    entry(summaryKey('outstanding'), 'client.outstanding'),
    entry(fin('live.openClient'), 'client.open'),
  ])] },
  drafts: { title: fin('drafts.title'), summary: own('drafts.summary'), groups: [
    group('here', [
      entry(fin('drafts.new'), 'drafts.add'),
      openRow('drafts.open'),
      entry(fin('drafts.all'), 'drafts.all'),
    ]),
    group('notes', [entry(own('terms.draft'), 'drafts.notInvoice', { invoices: summaryKey('invoices') })]),
  ] },
  draft: { title: fin('drafts.editorTitle'), summary: own('draft.summary'), groups: [
    group('forms', [
      entry(fin('drafts.parties'), 'draft.parties', { billTo: fin('drafts.chooseBillTo'),
        payer: fin('drafts.choosePayer'), delivery: fin('drafts.chooseDeliveryContact'),
        copy: fin('drafts.copyName') }),
      entry(fin('drafts.document'), 'draft.document'),
      entry(fin('drafts.lines'), 'draft.lines', { add: fin('drafts.addLine') }),
      entry(fin('drafts.files'), 'draft.files', { choose: fin('evidence.chooseFile'),
        link: fin('evidence.linkFile') }),
    ]),
    group('here', [
      entry(own('terms.saving'), 'draft.saving'),
      entry(actions('reviewInvoice'), 'draft.review', { check: actions('checkReview'),
        prepare: actions('preparation.prepare'), preparations: actions('preparation.inventory') }),
      entry(fin('drafts.delete'), 'draft.delete', { actions: fin('drafts.actions') }),
    ]),
  ] },
  unknown: { title: summaryKey('title'), summary: own('unknown.summary'), groups: [financeTaskMap] },
}
