import { z } from 'zod'
import { countryAccountantPackageModels } from './finance-accountant-country-models.js'

const documentFields = ['id', 'ledgerId', 'issuerId', 'issuerVersion', 'sellerName', 'sellerCountry',
  'sellerRegistrations', 'sellerTaxRegistrations', 'buyerName', 'buyerCountry', 'buyerTaxIdentifier', 'number',
  'issueDate', 'dueDate', 'currency', 'net', 'tax', 'gross', 'lines', 'operationId', 'evidenceHash', 'effectiveAt', 'deliveryEvidence',
  'regime', 'supplyKind', 'taxTreatment', 'territory', 'placeOfSupplyCountry', 'recipientTaxIdentifier', 'vatStatus',
  'supplyDate', 'originalTaxPointDate']
/** Only fields projected by the selected-team evidence readers can be emitted. */
export const accountantFields = {
  accounts: ['id', 'name', 'currency', 'openedOn', 'opening', 'periodOpening', 'balance'],
  movements: ['id', 'accountId', 'account', 'date', 'description', 'currency', 'amount', 'flow', 'transferKey',
    'reversesId', 'receiptId', 'reportCurrency', 'reportAmount', 'rate', 'rateDate', 'rateSource', 'rateRevision', 'exclusion'],
  receipts: ['id', 'date', 'supplierId', 'supplierName', 'number', 'label', 'currency', 'amount', 'lines',
    'filename', 'mime', 'storedHash', 'revision', 'voidedAt'],
  statements: ['id', 'accountId', 'account', 'endDate', 'currency', 'closingAmount', 'closed', 'revision',
    'contentHash', 'filename'],
  bankLines: ['id', 'accountId', 'statementId', 'date', 'currency', 'amount', 'description', 'externalId', 'matchedEntryIds'],
  payables: ['id', 'supplierId', 'supplierName', 'reference', 'issuedOn', 'dueDate', 'currency', 'amount',
    'outstanding', 'voidedOn', 'receiptId'],
  invoices: [...documentFields, 'payments', 'credits', 'outstanding', 'allocations', 'taxPointDate', 'localVat', 'localTaxFx',
    'vatPeriodEnd', 'accountingPeriodEnd'],
  credits: [...documentFields, 'originalInvoiceId', 'reason', 'correctionDate', 'originalDocument', 'recognition',
    'refundOrOffsetDate', 'taxRecognitionPeriodPending', 'vatPeriodEnd', 'accountingPeriodEnd'],
  journal: ['id', 'bookId', 'journalId', 'position', 'sequence', 'date', 'memo', 'accountId', 'currency',
    'side', 'amount', 'reversesId'],
  trialBalance: ['id', 'bookId', 'throughSequence', 'code', 'name', 'kind', 'currency', 'periodDebit', 'periodCredit',
    'closingDebit', 'closingCredit'],
}
export type AccountantSource = keyof typeof accountantFields
const source = z.enum(Object.keys(accountantFields) as [AccountantSource, ...AccountantSource[]])
export const accountantMonth = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$(?![\s\S])/)
const slug = z.string().regex(/^[a-z][a-z0-9-]{0,79}$(?![\s\S])/)
const field = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,79}$(?![\s\S])/)
const part = z.object({
  source, filename: z.string().regex(/^[a-z][a-z0-9-]{0,79}\.(csv|json)$(?![\s\S])/),
  format: z.enum(['csv', 'json']), fields: z.array(field).min(1),
}).strict().refine(p => p.filename !== 'manifest.json' && p.filename.endsWith('.' + p.format)
  && new Set(p.fields).size === p.fields.length && p.fields.every(f => accountantFields[p.source].includes(f)))
export const AccountantPackageModelSchema = z.object({
  id: slug, country: z.string().regex(/^[A-Z]{2}$/).nullable(), version: z.number().int().positive().safe(),
  effectiveFrom: accountantMonth, effectiveUntil: accountantMonth.optional(), originals: z.boolean(),
  accountantReview: z.array(z.object({ id: slug, appliesWhen: z.string().min(1), records: z.string().min(1),
    authorityUrl: z.string().url().startsWith('https://') }).strict()).optional(),
  parts: z.array(part).min(1), requirements: z.array(z.object({ id: slug, source, field }).strict()),
}).strict().refine(m => (!m.effectiveUntil || m.effectiveUntil >= m.effectiveFrom)
  && new Set(m.parts.map(p => p.filename)).size === m.parts.length
  && new Set(m.requirements.map(r => r.id)).size === m.requirements.length)
export type AccountantPackageModel = z.infer<typeof AccountantPackageModelSchema>

export const internalAccountantPackage: AccountantPackageModel = {
  id: 'internal', country: null, version: 1, effectiveFrom: '0001-01', originals: true,
  parts: source.options.map(key => {
    const format = ['receipts', 'invoices', 'credits'].includes(key) ? 'json' as const : 'csv' as const
    return { source: key, filename: key.replace(/[A-Z]/g, s => '-' + s.toLowerCase()) + '.' + format,
      format, fields: accountantFields[key] }
  }),
  requirements: [
    { id: 'supplier-reference', source: 'receipts', field: 'number' },
    { id: 'receipt-lines', source: 'receipts', field: 'lines' },
    { id: 'invoice-registration', source: 'invoices', field: 'sellerRegistrations' },
  ],
}
export const accountantPackageModels = [internalAccountantPackage,
  ...countryAccountantPackageModels(internalAccountantPackage)]
  .map(m => AccountantPackageModelSchema.parse(m))
export function effectiveAccountantModels(month: string) {
  if (!accountantMonth.safeParse(month).success) return []
  const active = accountantPackageModels.filter(m => month >= m.effectiveFrom
    && (!m.effectiveUntil || month <= m.effectiveUntil))
  if (new Set(active.map(m => m.id)).size !== active.length) throw new Error('Overlapping accountant package versions')
  return active
}
export const accountantPackageFilename = (model: AccountantPackageModel, month: string) =>
  (model.id.startsWith('accountant-') ? model.id : 'accountant-' + model.id) + '-' + month + '-v' + model.version + '.zip'
export function accountantPeriod(month: string) {
  const since = accountantMonth.parse(month) + '-01'
  const end = new Date(since + 'T00:00:00Z')
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  return { since, until: end.toISOString().slice(0, 10) }
}

export function previousAccountantMonth(businessDate: string) {
  const first = new Date(businessDate.slice(0, 7) + '-01T00:00:00Z')
  first.setUTCDate(0)
  return first.toISOString().slice(0, 7)
}
export const MonthEndChecklistSchema = z.object({ organizationId: z.string().uuid(), teamId: z.string().uuid(),
  month: accountantMonth, receipts: z.number().int().nonnegative().nullable(),
    unmatched: z.number().int().nonnegative().nullable(),
  canDownload: z.boolean() }).strict()
