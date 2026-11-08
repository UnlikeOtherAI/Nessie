import { validDate } from './business-model'
import { currencyCode, currencyPrecision, receiptMinor } from './receipt-model'
import { receiptDecimal, roundReceiptMinor } from './receipt-decimal'

/** Financial counterparties and document evidence; these are not human/SSO profile records. */
export type TaxDocumentReview = {
  regime: string; jurisdiction: string
  sellerName: string; sellerAddress: string; sellerTaxId: string
  buyerName: string; buyerAddress: string; buyerTaxId: string
  supplyDate: string; taxPoint: string; receivedDate: string; taxPeriod: string
  domesticTaxReviewed: string; domesticCurrency: string; domesticTax: string
  conversionDate: string; conversionRate: string; conversionSource: string; conversionReason: string
  originalReceiptId: string; originalReference: string; originalRevision: string
  originalDocument?: { id: string; revision: number; reference: string; currency: string
    net: string; tax: string; total: string }
}
export type TaxDocumentField = Exclude<keyof TaxDocumentReview, 'originalDocument'>
export type TaxDocumentContext = { issueDate: string; currency: string; tax: string; credit?: boolean }
export const emptyTaxDocument = (parties: Partial<TaxDocumentReview> = {}): TaxDocumentReview => ({
  regime: 'unreviewed', jurisdiction: 'unspecified', sellerName: '', sellerAddress: '', sellerTaxId: '',
  buyerName: '', buyerAddress: '', buyerTaxId: '', supplyDate: '', taxPoint: '', receivedDate: '', taxPeriod: '',
  domesticTaxReviewed: 'false', domesticCurrency: '', domesticTax: '', conversionDate: '', conversionRate: '',
  conversionSource: '', conversionReason: '', originalReceiptId: '', originalReference: '', originalRevision: '', ...parties,
})
export const taxDocumentFields: Record<string, TaxDocumentField> = Object.fromEntries([
  'regime', 'jurisdiction', 'sellerName', 'sellerAddress', 'sellerTaxId', 'buyerName', 'buyerAddress', 'buyerTaxId',
  'supplyDate', 'taxPoint', 'receivedDate', 'taxPeriod', 'domesticTaxReviewed', 'domesticCurrency', 'domesticTax',
  'conversionDate', 'conversionRate', 'conversionSource', 'conversionReason', 'originalReceiptId', 'originalReference',
].map(key => [`tax-document-${key}`, key as TaxDocumentField]))

export const taxDocumentConversionMinor = (doc: TaxDocumentReview, context: TaxDocumentContext): number | undefined => {
  const original = receiptMinor(context.tax, context.currency), rate = receiptDecimal(doc.conversionRate, 12)
  if (original === undefined || !rate || rate.numerator === 0n) return undefined
  return roundReceiptMinor(BigInt(original) * rate.numerator * 10n ** BigInt(currencyPrecision(doc.domesticCurrency)),
    rate.denominator * 10n ** BigInt(currencyPrecision(context.currency)))
}
/** Validate only the explicitly chosen review; never infer registration, jurisdiction or tax eligibility. */
export const taxDocumentIssues = (doc: TaxDocumentReview | undefined,
  context: TaxDocumentContext): Record<string, string> => {
  if (!doc || doc.regime === 'unreviewed') return {}
  const errors: Record<string, string> = {}
  const reject = (key: keyof TaxDocumentReview, message: string) => { errors[`tax-document-${key}`] = `taxDocuments.${message}` }
  if (!['standard', 'simplified', 'other'].includes(doc.regime)) reject('regime', 'regimeError')
  if (!['GB', 'CZ', 'other'].includes(doc.jurisdiction)) reject('jurisdiction', 'jurisdictionError')
  if (!doc.sellerName.trim()) reject('sellerName', 'required')
  if (doc.regime === 'standard') {
    for (const key of ['sellerAddress', 'sellerTaxId', 'buyerName', 'buyerAddress'] as const) {
      if (!doc[key].trim()) reject(key, 'required')
    }
    for (const key of ['supplyDate', 'taxPoint'] as const) if (!validDate(doc[key])) reject(key, 'dateError')
  }
  for (const key of ['supplyDate', 'taxPoint', 'receivedDate'] as const) {
    if (doc[key] && !validDate(doc[key])) reject(key, 'dateError')
  }
  if (doc.taxPeriod && !/^\d{4}-(0[1-9]|1[0-2])$/.test(doc.taxPeriod)) reject('taxPeriod', 'periodError')
  if (context.credit && !doc.originalReference.trim()) reject('originalReference', 'originalError')
  const domestic = doc.jurisdiction === 'GB' ? 'GBP' : doc.jurisdiction === 'CZ' ? 'CZK' : undefined
  const originalTax = receiptMinor(context.tax, context.currency)
  const foreignTax = doc.regime === 'standard' && domestic && currencyCode(context.currency) !== domestic && originalTax !== 0
  if (foreignTax && doc.domesticTaxReviewed !== 'true') reject('domesticTaxReviewed', 'domesticRequired')
  if (doc.domesticTaxReviewed === 'true') {
    if (!['GBP', 'CZK', 'EUR', 'USD', 'JPY', 'KWD'].includes(doc.domesticCurrency)
      || foreignTax && doc.domesticCurrency !== domestic) reject('domesticCurrency', 'currencyError')
    const amount = receiptMinor(doc.domesticTax, doc.domesticCurrency)
    if (amount === undefined) reject('domesticTax', 'amountError')
    if (originalTax === undefined) reject('domesticTax', 'amountError')
    if (currencyCode(context.currency) === doc.domesticCurrency || originalTax === 0) {
      if (amount !== originalTax && !doc.conversionReason.trim()) {
        reject('conversionReason', 'overrideReason')
      }
    } else {
      if (!validDate(doc.conversionDate)) reject('conversionDate', 'dateError')
      const rate = receiptDecimal(doc.conversionRate, 12)
      if (!rate || rate.numerator === 0n) reject('conversionRate', 'rateError')
      if (!doc.conversionSource.trim()) reject('conversionSource', 'required')
      const converted = taxDocumentConversionMinor(doc, context)
      if (converted === undefined) reject('domesticTax', 'amountError')
      else if (amount !== undefined && converted !== amount && !doc.conversionReason.trim()) {
        reject('conversionReason', 'overrideReason')
      }
    }
  }
  return errors
}
