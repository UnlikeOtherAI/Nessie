import { invoiceForScreen } from './invoice-identity'
import { invoiceTotals, minorUnits } from './business-model'
import { creditDocumentIssues, invoiceCredits, invoiceCreditMinor, nextCreditReference,
  prepareCreditDocument, creditTaxDocument, type CreditDocument } from './credit-documents'
import { creditLineFields, creditQuantityField } from './credit-lines'
import { taxDocumentEditor, taxDocumentFacts } from './tax-document-controls'
import { appendFinanceContent, financeField, financeMoney, type FinanceSession } from './finance-records'
import type { MockNode, MockScreen } from './mock-types'

const text = (id: string, key: string): MockNode => ({ id, component: 'paragraph',
  props: { textKey: `creditDocuments.${key}` } })
const facts = (id: string, rows: [string, string][]): MockNode => ({ id, component: 'table',
  presentation: { kind: 'facts', label: 'label', value: 'value' }, props: {
    columns: [{ key: 'label', label: '' }, { key: 'value', label: '' }],
    rows: rows.map(([key, value]) => ({ labelKey: `creditDocuments.${key}`, value })),
  } })

const lineFacts = (doc: CreditDocument): MockNode[] => (doc.lines ?? []).map(line => ({
  id: `${doc.id}-line-${line.originalLineId}`, component: 'section', children: [
    { id: `${doc.id}-line-${line.originalLineId}-title`, component: 'heading', props: { level: 3,
      text: doc.original.lines.find(original => original.id === line.originalLineId)?.description } },
    facts(`${doc.id}-line-${line.originalLineId}-amounts`, [
      ...line.creditedQuantity ? [['quantity', line.creditedQuantity] as [string, string]] : [],
      ['netDifference', financeMoney((line.netMinor ?? 0) / 100, doc.currency)],
      ['taxDifference', financeMoney((line.taxMinor ?? 0) / 100, doc.currency)],
    ]),
  ],
}))

export const creditDocumentFieldErrors = (session: FinanceSession): Record<string, string> => {
  if (session.records.business.error !== 'creditDocument') return {}
  const id = invoiceForScreen('invoice_credit', session)!, invoice = session.records.business.invoices[id]
  if (!invoice) return {}
  const amount = minorUnits(financeField(session, 'invoice_credit', 'input_1023', '0')) ?? 0
  return creditDocumentIssues(session, prepareCreditDocument(session, invoice, amount,
    financeField(session, 'invoice_credit', 'input_1024')))
}

/** Existing credit editor and invoice History own the review and immutable document readback. */
export const projectCreditDocuments = (source: MockScreen, screen: string, session: FinanceSession): MockScreen => {
  const id = invoiceForScreen(screen, session)
  if (!id) return source
  const invoice = session.records.business.invoices[id]
  if (!invoice) return source
  if (screen === 'invoice_credit') {
    if (invoiceCreditMinor(session, invoice.id) >= invoiceTotals(invoice).total) return source
    const field = (id: string, key: string, value: string, inputType?: string): MockNode => ({ id,
      component: 'input', props: { labelKey: `creditDocuments.${key}`, value, inputType } })
    const reviewed = financeField(session, screen, 'credit-tax-reviewed', 'false') === 'true'
    return appendFinanceContent(source, [
      { id: 'credit-document-fields', component: 'section', children: [
        { id: 'credit-reference-date', component: 'row', children: [
          field('credit-reference', 'reference', nextCreditReference(session)),
          field('credit-date', 'date', '2026-11-07', 'date'),
        ] },
        { id: 'credit-tax-reviewed', component: 'checkbox', props: { labelKey: 'creditDocuments.reviewed', checked: false } },
        ...reviewed ? invoice.lines.map((line, index): MockNode => {
          const [net, tax] = creditLineFields(line.id, index)
          return { id: `credit-line-${line.id}`, component: 'section', children: [
            { id: `credit-line-${line.id}-title`, component: 'heading', props: { level: 3, text: line.description } },
            field(creditQuantityField(line.id), 'quantity', ''),
            { id: `credit-line-${line.id}-amounts`, component: 'row', children: [
              field(net, 'netReduction', '0.00'), field(tax, 'taxReduction', '0.00'),
            ] },
          ] }
        }) : [text('credit-tax-pending', 'pendingHelp')],
        { id: 'credit-source', component: 'select', props: { labelKey: 'creditDocuments.source',
          value: '', options: [{ value: '', label: '' }, ...Object.values(session.records.receipts.byId)
            .filter(item => !['Deleted', 'Duplicate'].includes(item.status))
            .map(item => ({ value: item.id, label: `${item.values.reference || item.id} · ${item.values.supplier}` }))] } },
      ] },
      taxDocumentEditor(creditTaxDocument(session, invoice), creditDocumentFieldErrors(session), false, [], true),
    ])
  }
  if (screen === 'invoice_credit_review') {
    const draft = session.records.business.creditDraft
    if (!draft || draft.invoiceId !== id) return source
    const doc = draft.document
    return appendFinanceContent(source, [facts('credit-reviewed-document', [
      ['reference', doc.reference], ['date', doc.date], ['original', invoice.reference],
      ...doc.taxReview === 'reviewed' ? [
        ['netDifference', financeMoney((doc.netMinor ?? 0) / 100, doc.currency)],
        ['taxDifference', financeMoney((doc.taxMinor ?? 0) / 100, doc.currency)],
      ] as [string, string][] : [],
      ['totalDifference', financeMoney(doc.totalMinor / 100, doc.currency)],
    ]), ...lineFacts(doc),
    ...doc.document ? [taxDocumentFacts('credit-tax-review', doc.document, doc.date)] : [],
    ...doc.taxReview === 'pending' ? [text('credit-review-pending', 'pendingHelp')] : []])
  }
  const docs = invoiceCredits(session, id)
  if (screen === 'invoice_history') return appendFinanceContent(source, docs.map(doc => ({
    id: `credit-document-${doc.id}`, component: 'section', children: [
      { id: `${doc.id}-title`, component: 'heading', props: { level: 2, text: doc.reference } },
      facts(`${doc.id}-facts`, [['date', doc.date], ['original', doc.original.reference],
        ['originalDate', doc.original.issued],
        ['originalTotal', financeMoney(invoiceTotals(doc.original).total / 100, doc.currency)], ['reason', doc.reason],
        ...doc.taxReview === 'reviewed' ? [
          ['netDifference', financeMoney((doc.netMinor ?? 0) / 100, doc.currency)],
          ['taxDifference', financeMoney((doc.taxMinor ?? 0) / 100, doc.currency)],
        ] as [string, string][] : [],
        ['totalDifference', financeMoney(doc.totalMinor / 100, doc.currency)],
        ...doc.source ? [['supportingEvidence', session.records.receipts.byId[doc.source.receiptId]?.values.reference
          || session.records.receipts.byId[doc.source.receiptId]?.values.supplier || '—'] as [string, string]] : [],
      ]), ...doc.source ? [{ id: `credit-source-open:${doc.id}`, component: 'button',
        props: { labelKey: 'creditDocuments.openSource', variant: 'secondary' },
        interaction: [{ type: 'navigation' as const, targetRoute: doc.source.sourceId
          ? `receipt_source?receipt=${doc.source.receiptId}&source=${doc.source.sourceId}`
          : `receipt_review?receipt=${doc.source.receiptId}` }],
      }] : [], ...lineFacts(doc),
      ...doc.document ? [taxDocumentFacts(`${doc.id}-tax-review`, doc.document, doc.date)] : [],
      ...doc.taxReview === 'pending' ? [text(`${doc.id}-pending`, 'pendingHelp')] : [],
    ],
  })))
  if (['invoice', 'invoice_issued', 'invoice_015_paid', 'invoice_012', 'invoice_013_paid',
    'invoice_overdue', 'invoice_design_issued', 'invoice_design_paid', 'invoice_remainder_issued',
    'invoice_remainder_paid'].includes(screen)) return appendFinanceContent(source, docs.map(doc => ({
    id: `credit-inspect-${doc.id}`, component: 'button', props: { labelKey: 'creditDocuments.inspect',
      labelValues: { reference: doc.reference }, variant: 'secondary' },
    interaction: [{ type: 'navigation', targetRoute: `invoice_history?invoice=${id}` }],
  })))
  return source
}
