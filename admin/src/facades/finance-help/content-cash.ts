import { entry, fin, group, openRow, own, searchEntry, summaryKey, type FinanceHelpPageContent } from './content'
import type { FinanceHelpPageId } from './pages'

const act = (id: string) => fin('cash.action.' + id)
const transferLabels = {
  destination: fin('cash.destination'), amount: fin('cash.amount'), received: fin('cash.receivedAmount'),
  fee: fin('cash.feeAmount'), date: fin('cash.date'),
}
const entryLabels = {
  account: fin('cash.account'), date: fin('cash.date'), description: fin('cash.description'),
  amount: fin('cash.amount'), supplier: fin('cash.supplier'), receipt: fin('cash.receipt'),
}

type CashHelpPage = Extract<FinanceHelpPageId, 'accounts' | 'accountLedger' | 'transactions' | 'transaction'
  | 'receipts' | 'receipt' | 'suppliers' | 'supplier' | 'supplierBill' | 'unpaidBills' | 'schedules' | 'schedule' | 'templates'
  | 'template' | 'reports' | 'preferences'>

export const cashHelp: Record<CashHelpPage, FinanceHelpPageContent> = {
  accounts: { title: fin('menu.accounts'), summary: own('accounts.summary'), groups: [group('here', [
    entry(act('account'), 'accounts.add', { name: fin('cash.name'), currency: fin('cash.currency'),
      date: fin('cash.date'), opening: fin('cash.opening'), add: act('account') }),
    openRow('accounts.open'), searchEntry,
  ])] },
  accountLedger: { title: fin('cash.ledger'), summary: own('accountLedger.summary'), groups: [group('here', [
    entry(act('entry'), 'accountLedger.entry', { date: fin('cash.date'), description: fin('cash.description'),
      amount: fin('cash.amount') }),
    entry(act('transfer'), 'accountLedger.transfer', transferLabels),
    entry(fin('cash.manageAccount'), 'accountLedger.manage', { rename: act('renameAccount'),
      archive: act('archiveAccount'), reactivate: act('reactivateAccount') }),
    entry(fin('menu.schedules'), 'accountLedger.schedules'),
    entry(fin('cash.from'), 'accountLedger.period', { through: fin('cash.to') }),
    openRow('transactions.open'), searchEntry,
  ])] },
  transactions: { title: fin('menu.transactions'), summary: own('transactions.summary'), groups: [group('here', [
    entry(act('entry'), 'transactions.entry', entryLabels),
    entry(act('transfer'), 'transactions.transfer', { account: fin('cash.account'), ...transferLabels }),
    entry(fin('menu.templates'), 'transactions.templates'),
    entry(own('terms.filters'), 'transactions.filters', { categories: fin('cashLabels.allCategories'),
      tags: fin('cashLabels.allTags'), search: fin('cash.search') }),
    openRow('transactions.open'),
  ])] },
  transaction: { title: fin('cash.movement'), summary: own('transaction.summary'), groups: [group('here', [
    entry(fin('cashLabels.edit'), 'transaction.classify', { assign: fin('cashLabels.assignCategory'),
      split: fin('cashLabels.addSplit'), save: fin('cashLabels.saveClassification'),
      history: fin('cashLabels.history') }),
    entry(fin('cash.receiptMatch.findReceipt'), 'transaction.findReceipt'),
    entry(act('reverseEntry'), 'transaction.reverse', { reverseTransfer: act('reverseTransfer'),
      reconciliation: fin('cash.reconciliation') }),
    entry(own('terms.links'), 'transaction.links'),
  ])] },
  receipts: { title: fin('menu.receipts'), summary: own('receipts.summary'), groups: [
    group('here', [
      entry(act('receipt'), 'receipts.add', { original: fin('cash.original'), description: fin('cash.description'),
        date: fin('cash.date'), currency: fin('cash.currency'), amount: fin('cash.amount'),
        number: fin('cash.receiptNumber'), supplier: fin('cash.supplier') }),
      entry(fin('cash.receiptCategory.title'), 'receipts.suggestion', {
        skip: fin('cash.receiptCategory.skipOnUpload'), suggest: fin('cash.receiptCategory.suggest'),
      }),
      openRow('receipts.open'), searchEntry,
      entry(own('terms.clientPayments'), 'receipts.clientPayments', { settlements: summaryKey('settlements') }),
    ]),
    group('words', [
      entry(fin('cash.unposted'), 'receipts.unposted'),
      entry(fin('cash.posted'), 'receipts.posted'),
      entry(fin('cash.voided'), 'receipts.voided'),
    ]),
  ] },
  receipt: { title: fin('cash.receipt'), summary: own('receipt.summary'), groups: [group('here', [
    entry(fin('cash.receiptCategory.suggest'), 'receipt.categorySuggest', { choose: fin('cash.receiptCategory.choose') }),
    entry(fin('cash.receiptCategory.title'), 'receipt.category', {
      choose: fin('cash.receiptCategory.choose'), another: fin('cash.receiptCategory.chooseAnother'),
      save: fin('cash.receiptCategory.save'),
    }),
    entry(fin('cash.receiptCategory.change'), 'receipt.categoryChange', {
      save: fin('cash.receiptCategory.save'), edit: fin('cashLabels.edit'),
    }),
    entry(fin('cash.receiptCategory.again'), 'receipt.categoryRetry', {
      choose: fin('cash.receiptCategory.choose'), save: fin('cash.receiptCategory.save'),
      add: fin('cash.receiptCategory.addCategories'),
      preferences: fin('menu.preferences'),
    }),
    entry(act('postReceipt'), 'receipt.post', { account: fin('cash.account'), paidDate: fin('cash.paidDate') }),
    entry(fin('cash.receiptMatch.findExpense'), 'receipt.match', { detach: fin('cash.receiptMatch.detach') }),
    entry(act('editReceipt'), 'receipt.edit'),
    entry(act('voidReceipt'), 'receipt.void', { reconciliation: fin('cash.reconciliation') }),
    entry(fin('cash.receiptLines.title'), 'receipt.lines', { add: fin('cash.receiptLines.add'),
      edit: fin('cash.receiptLines.edit') }),
    entry(fin('cash.receiptLines.priceBasis'), 'receipt.priceBasis', {
      inclusive: fin('cash.receiptLines.price.inclusive'), exclusive: fin('cash.receiptLines.price.exclusive'),
      rate: fin('cash.receiptLines.rate'),
    }),
    entry(fin('cash.download'), 'receipt.download'),
  ])] },
  suppliers: { title: fin('menu.suppliers'), summary: own('suppliers.summary'), groups: [group('here', [
    entry(act('supplier'), 'suppliers.add', { name: fin('cash.name'), reference: fin('cash.reference') }),
    openRow('suppliers.open'), entry(fin('payables.billsTab'), 'suppliers.unpaid'), searchEntry,
  ])] },
  supplier: { title: fin('cash.supplier'), summary: own('supplier.summary'), groups: [group('here', [
    entry(fin('payables.bill'), 'supplier.addBill', { reference: fin('cash.reference'),
      issued: fin('payables.issuedOn'), due: fin('payables.dueOn'), currency: fin('cash.currency'),
      amount: fin('cash.amount'), source: fin('payables.source') }),
    openRow('supplier.open', { payment: fin('payables.payment'), credit: fin('payables.credit') }),
    entry(fin('payables.outstanding'), 'supplier.outstanding'),
  ])] },
  unpaidBills: { title: fin('payables.unpaidBills'), summary: own('suppliers.unpaid'), groups: [group('here', [
    entry(fin('payables.dueOn'), 'suppliers.dueRange'),
    openRow('supplier.open', { payment: fin('payables.payment'), credit: fin('payables.credit') }),
  ])] },
  supplierBill: { title: fin('payables.billDetailsLabel'), summary: own('supplierBill.summary'), groups: [
    group('here', [
      entry(fin('payables.payment'), 'supplierBill.payment', { source: fin('payables.paymentSource'),
        link: fin('payables.linkDebit'), new: fin('payables.newDebit'), reference: fin('cash.reference'),
        date: fin('cash.date'), amount: fin('cash.amount'), account: fin('cash.account') }),
      { term: fin('payables.detachDebit'), text: fin('payables.detachDebitHelp'), labels: {} },
      entry(fin('payables.credit'), 'supplierBill.credit'),
      entry(fin('payables.reversal'), 'supplierBill.reversal', { activity: fin('payables.activity') }),
      entry(fin('payables.openMovement'), 'supplierBill.movement'),
    ]),
  ] },
  schedules: { title: fin('menu.schedules'), summary: own('schedules.summary'), groups: [group('here', [
    entry(act('schedule'), 'schedules.add', { kind: fin('cash.scheduleKind'), account: fin('cash.account'),
      amount: fin('cash.amount'), date: fin('cash.date'), unit: fin('cash.unit'), interval: fin('cash.interval'),
      ends: fin('cash.schedule.endRule') }),
    openRow('schedules.open'), searchEntry,
    entry(own('terms.manual'), 'schedules.manual'),
  ])] },
  schedule: { title: fin('cash.schedule.details'), summary: own('schedule.summary'), groups: [group('here', [
    entry(act('postScheduled'), 'schedule.post'),
    entry(act('skipSchedule'), 'schedule.skip'),
    entry(act('pauseSchedule'), 'schedule.pause', { resume: act('resumeSchedule') }),
    entry(act('editSchedule'), 'schedule.edit'),
    entry(act('stopSchedule'), 'schedule.cancel'),
    entry(fin('cash.schedule.history'), 'schedule.history'),
  ])] },
  templates: { title: fin('menu.templates'), summary: own('templates.summary'), groups: [group('here', [
    entry(act('createTemplate'), 'templates.add', { kind: fin('cash.templateKind'), name: fin('cash.name'),
      account: fin('cash.account'), description: fin('cash.description'), amount: fin('cash.amount'),
      supplier: fin('cash.supplier'), category: fin('cash.category') }),
    openRow('templates.open'), searchEntry,
  ])] },
  template: { title: own('template.title'), summary: own('template.summary'), groups: [group('here', [
    entry(fin('cash.template.use'), 'template.use'),
    entry(act('editTemplate'), 'template.edit'),
    entry(act('archiveTemplate'), 'template.archive'),
  ])] },
  reports: { title: fin('menu.reports'), summary: own('reports.summary'), groups: [
    group('here', [
      entry(fin('cashReports.period'), 'reports.period', { from: fin('cash.from'), through: fin('cash.to'),
        currency: fin('cashReports.reportingCurrency'), apply: fin('cashReports.apply') }),
      entry(fin('ledgerStatements.title'), 'statementHelp.switch'),
      entry(fin('cashReports.cashFlow'), 'reports.flow', { sources: fin('cashReports.sourceEntries') }),
      entry(fin('cashReports.flow'), 'reports.flowType'),
      entry(fin('cashReports.missing_rate'), 'reports.missingRate', { preferences: fin('menu.preferences') }),
    ]),
    group('export', [
      entry(fin('cashReports.freezeExport'), 'reports.freeze', { section: fin('cashReports.accountantExport'),
        csv: fin('cashReports.csv'), json: fin('cashReports.json') }),
      entry(fin('cashReports.recentExports'), 'reports.recent'),
    ]),
  ] },
  preferences: { title: fin('menu.preferences'), summary: own('preferences.summary'), groups: [group('here', [
    entry(fin('reporting.settings'), 'preferences.settings', { currency: fin('reporting.currency'),
      timeZone: fin('reporting.timezone'), save: fin('reporting.settingsSubmit') }),
    entry(fin('reporting.add'), 'preferences.rate', { save: fin('reporting.rateSubmit'),
      correct: fin('reporting.correct') }),
    entry(fin('reporting.conversion'), 'preferences.conversion', { preview: fin('reporting.conversionSubmit') }),
    entry(fin('cashLabels.categories'), 'preferences.categories', { addCategory: fin('cashLabels.addCategory'),
      addTag: fin('cashLabels.addTag'), tags: fin('cashLabels.tags') }),
  ])] },
}
