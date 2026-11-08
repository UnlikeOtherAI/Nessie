import type { TaxDocumentReview, TaxDocumentField } from './tax-document'
import type { MockNode } from './mock-types'

const section = (id: string, key: string, children: MockNode[]): MockNode => ({ id, component: 'section',
  children: [{ id: `${id}-title`, component: 'heading', props: { level: 2, textKey: `taxDocuments.${key}` } }, ...children] })
const row = (id: string, children: MockNode[]): MockNode => ({ id, component: 'row', children })
const input = (doc: TaxDocumentReview, key: TaxDocumentField, errors: Record<string, string>,
  type?: string): MockNode => ({ id: `tax-document-${key}`, component: 'input',
  props: { labelKey: `taxDocuments.${key}`, value: doc[key], inputType: type, errorKey: errors[`tax-document-${key}`] } })
const select = (doc: TaxDocumentReview, key: TaxDocumentField, options: string[],
  errors: Record<string, string>): MockNode => ({ id: `tax-document-${key}`, component: 'select', props: {
  labelKey: `taxDocuments.${key}`, value: doc[key], options,
  optionKeys: Object.fromEntries(options.map(value => [value, `taxDocuments.option_${value || 'unspecified'}`])),
  errorKey: errors[`tax-document-${key}`],
} })

export const taxDocumentEditor = (doc: TaxDocumentReview, errors: Record<string, string>, credit: boolean,
  originals: { value: string; label: string }[], invoiceCredit = false): MockNode => {
  const fields: MockNode[] = [select(doc, 'regime', ['unreviewed', 'standard', 'simplified', 'other'], errors)]
  if (doc.regime !== 'unreviewed') {
    fields.push(select(doc, 'jurisdiction', ['unspecified', 'GB', 'CZ', 'other'], errors),
      row('tax-seller-name-id', [input(doc, 'sellerName', errors), input(doc, 'sellerTaxId', errors)]),
      input(doc, 'sellerAddress', errors),
      row('tax-buyer-name-id', [input(doc, 'buyerName', errors), input(doc, 'buyerTaxId', errors)]),
      input(doc, 'buyerAddress', errors),
      row('tax-supply-point', [input(doc, 'supplyDate', errors, 'date'), input(doc, 'taxPoint', errors, 'date')]),
      row('tax-received-period', [input(doc, 'receivedDate', errors, 'date'), input(doc, 'taxPeriod', errors, 'month')]))
    if (credit && !invoiceCredit) fields.push({ id: 'tax-document-originalReceiptId', component: 'select', props: {
      labelKey: 'taxDocuments.originalReceiptId', value: doc.originalReceiptId,
      options: [{ value: '', label: '' }, ...originals], errorKey: errors['tax-document-originalReceiptId'],
    } }, input(doc, 'originalReference', errors))
    fields.push({ id: 'tax-document-domesticTaxReviewed', component: 'checkbox', props: {
      labelKey: 'taxDocuments.domesticTaxReviewed', checked: doc.domesticTaxReviewed === 'true',
      value: doc.domesticTaxReviewed, errorKey: errors['tax-document-domesticTaxReviewed'],
    } })
    if (doc.domesticTaxReviewed === 'true') fields.push(
      row('tax-domestic-amount', [select(doc, 'domesticCurrency', ['', 'GBP', 'CZK', 'EUR', 'USD', 'JPY', 'KWD'], errors),
        input(doc, 'domesticTax', errors)]),
      row('tax-conversion-date-rate', [input(doc, 'conversionDate', errors, 'date'), input(doc, 'conversionRate', errors)]),
      input(doc, 'conversionSource', errors), input(doc, 'conversionReason', errors))
  }
  return section('tax-document-review', 'title', fields)
}

export const taxDocumentFacts = (id: string, doc: TaxDocumentReview,
  issueDate?: string): MockNode => section(id, 'title', [{
  id: `${id}-facts`, component: 'table', presentation: { kind: 'facts', label: 'label', value: 'value' }, props: {
    columns: [{ key: 'label', label: '' }, { key: 'value', label: '' }],
    rows: [
      ...issueDate ? [{ labelKey: 'taxDocuments.issueDate', value: issueDate }] : [],
      { labelKey: 'taxDocuments.regime', valueKey: `taxDocuments.option_${doc.regime}` },
      { labelKey: 'taxDocuments.jurisdiction', valueKey: `taxDocuments.option_${doc.jurisdiction}` },
      { labelKey: 'taxDocuments.domesticTaxReviewed', valueKey: doc.domesticTaxReviewed === 'true'
        ? 'taxDocuments.option_reviewed' : 'taxDocuments.option_unreviewed' },
      ...Object.entries(doc).filter(([key, value]) => typeof value === 'string' && value
        && !['regime', 'jurisdiction', 'domesticTaxReviewed', 'originalReceiptId', 'originalRevision'].includes(key)
        && (doc.domesticTaxReviewed === 'true' || !key.startsWith('domestic') && !key.startsWith('conversion')))
        .map(([key, value]) => ({ labelKey: `taxDocuments.${key}`, value })),
      ...doc.originalDocument ? [{ labelKey: 'taxDocuments.originalTotal',
        value: `${doc.originalDocument.total} ${doc.originalDocument.currency.slice(0, 3)}` }] : [],
    ],
  },
}])

