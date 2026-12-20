import { actions, delivery, documents, entry, group, openRow, own, settlements, summaryKey,
  type FinanceHelpEntry, type FinanceHelpPageContent } from './content'
import type { FinanceHelpPageId } from './pages'

type Kind = 'invoice' | 'credit'

const inventory = (kind: Kind, extra: readonly FinanceHelpEntry[]): FinanceHelpPageContent => ({
  title: documents(kind + '.inventory'), summary: own(kind + 's.summary'), groups: [
    group('here', [
      openRow(kind + 's.open'),
      entry(actions('preparation.inventory'), 'documents.preparations'),
      entry(documents('filters.clear'), 'documents.clearFilter'),
    ]),
    group('words', extra),
    group('notes', [entry(own('terms.history'), 'documents.history')]),
  ],
})

const preparations = (kind: Kind): FinanceHelpPageContent => ({
  title: actions('preparation.inventory'), summary: own(kind + 'Preparations.summary'), groups: [
    group('here', [openRow('preparations.open')]),
    group('words', [
      entry(actions('preparation.states.prepared'), 'preparations.prepared'),
      entry(actions('preparation.states.issued'), 'preparations.issued'),
    ]),
  ],
})

const preparation = (kind: Kind): FinanceHelpPageContent => ({
  title: own(kind + 'Preparation.title'), summary: own(kind + 'Preparation.summary'), groups: [
    group('here', [
      entry(actions('preparation.downloadPdf'), 'preparation.download'),
      entry(delivery('open'), 'preparation.email', { review: delivery('review'), send: delivery('send') }),
      entry(actions('preparation.addEvidence'), 'preparation.evidence', {
        choose: actions('preparation.chooseEvidence'), template: actions('preparation.downloadTemplate'),
        record: actions('preparation.recordEvidence') }),
      entry(actions('preparation.finalize'), 'preparation.finalize', { confirm: actions('preparation.confirmIssue') }),
      entry(actions('preparation.openIssued'), 'preparation.openIssued'),
      entry(own('terms.czech'), 'preparation.czech'),
    ]),
  ],
})

const disputeLabels = { disputes: documents('disputes.title'), resolve: documents('disputes.resolve') }

type DocumentHelpPage = Extract<FinanceHelpPageId, 'issuer' | 'invoices' | 'invoice' | 'invoicePreparations'
  | 'invoicePreparation' | 'credits' | 'credit' | 'creditPreparations' | 'creditPreparation' | 'settlements'
  | 'settlement'>

export const documentHelp: Record<DocumentHelpPage, FinanceHelpPageContent> = {
  issuer: { title: summaryKey('issuer'), summary: own('issuer.summary'), groups: [
    group('here', [
      entry('financeNativeIssuer:entityBar.title', 'issuer.entity'),
      entry('financeNativeIssuer:tabs.identity', 'issuer.identity'),
      entry('financeNativeIssuer:tabs.tax', 'issuer.tax'),
      entry('financeNativeIssuer:tabs.appearance', 'issuer.appearance',
        { download: 'financeNativeIssuer:appearance.downloadSamplePdf' }),
      entry('financeNativeIssuer:save', 'issuer.save'),
      entry('financeNativeIssuer:tabs.series', 'issuer.series', { create: 'financeNativeIssuer:createSeries' }),
      entry('financeNativeIssuer:check', 'issuer.recovery'),
    ]),
  ] },
  invoices: inventory('invoice', [entry(documents('invoice.due'), 'invoices.outstanding')]),
  invoice: { title: documents('invoice.detail'), summary: own('invoice.summary'), groups: [
    group('here', [
      entry(documents('invoice.balance'), 'invoice.balance', { payments: documents('invoice.payments'),
        credits: documents('invoice.credits'), due: documents('invoice.due') }),
      entry(own('terms.clientPayment'), 'invoice.payment', { settlements: summaryKey('settlements'),
        record: settlements('actions.settlement.record'), allocate: settlements('actions.allocation.create') }),
      entry(documents('disputes.record'), 'invoice.dispute', disputeLabels),
      entry(actions('reviewCredit'), 'invoice.credit', { preparations: actions('preparation.inventory') }),
      entry(documents('artifacts.title'), 'invoice.pdf', { pdf: documents('artifacts.pdf') }),
      entry(documents('recovery.check'), 'documents.recovery'),
    ]),
    group('notes', [entry(own('terms.history'), 'documents.history')]),
  ] },
  invoicePreparations: preparations('invoice'),
  invoicePreparation: preparation('invoice'),
  credits: inventory('credit', [entry(documents('credit.detail'), 'credits.meaning')]),
  credit: { title: documents('credit.detail'), summary: own('credit.summary'), groups: [
    group('here', [
      entry(documents('credit.original'), 'credit.original'),
      entry(documents('credit.balance'), 'credit.balance', { allocated: documents('credit.allocated'),
        refunds: documents('credit.refunds'), available: documents('credit.available') }),
      entry(own('terms.creditAllocation'), 'credit.allocation', { allocate: settlements('actions.allocation.create'),
        refund: settlements('actions.refund.record') }),
      entry(documents('artifacts.title'), 'credit.pdf', { pdf: documents('artifacts.pdf') }),
      entry(documents('recovery.check'), 'documents.recovery'),
    ]),
    group('notes', [entry(own('terms.history'), 'documents.history')]),
  ] },
  creditPreparations: preparations('credit'),
  creditPreparation: preparation('credit'),
  settlements: { title: settlements('title'), summary: own('settlements.summary'), groups: [
    group('here', [
      entry(settlements('actions.settlement.record'), 'settlements.record', {
        debtor: settlements('chooseDebtor'), evidence: settlements('chooseEvidence'),
        reference: settlements('statementReference'), use: settlements('useReference'),
        review: settlements('review'), confirm: settlements('confirm') }),
      openRow('settlements.open', { allocate: settlements('actions.allocation.create') }),
      entry(settlements('refresh'), 'settlements.refresh'),
    ]),
    group('notes', [
      entry(own('terms.noMoney'), 'settlements.noMoney'),
      entry(own('terms.lostResponse'), 'settlements.recovery', { recover: settlements('recover') }),
    ]),
  ] },
  settlement: { title: settlements('receiptTitle'), summary: own('settlement.summary'), groups: [
    group('here', [
      entry(settlements('actions.allocation.create'), 'settlement.allocate', {
        review: settlements('review'), confirm: settlements('confirm') }),
      entry(settlements('actions.allocation.reverse'), 'settlement.reverse', { list: settlements('allocations') }),
      entry(settlements('actions.refund.record'), 'settlement.refund', { evidence: settlements('chooseEvidence') }),
      entry(settlements('currentCapacity'), 'settlement.capacity'),
      entry(settlements('history'), 'settlement.history'),
    ]),
    group('notes', [entry(own('terms.lostResponse'), 'settlements.recovery', { recover: settlements('recover') })]),
  ] },
}
