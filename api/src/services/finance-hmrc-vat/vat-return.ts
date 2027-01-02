import { receiptHeaders } from './responses.js'
import { z } from 'zod'
import { isValidIsoDate } from '../finance-country/period-and-fx.js'

const date = z.string().refine(isValidIsoDate)
const obligation = z.object({
  start: date,
  end: date,
  due: date,
  periodKey: z.string().regex(/^[A-Z0-9#]{4}$/),
  status: z.enum(['O', 'F']),
  received: date.optional(),
}).refine(row => row.start <= row.end && (row.status !== 'O' || !row.received))

export type VatPeriod = Readonly<Pick<z.infer<typeof obligation>, 'start' | 'end' | 'due'>>

export function openPeriods(body: unknown, today: string) {
  const result = z.object({ obligations: z.array(obligation) }).safeParse(body)
  if (!result.success) throw new Error('Invalid HMRC obligations')
  const rows = result.data.obligations
  if (new Set(rows.map(row => row.periodKey)).size !== rows.length) {
    throw new Error('Ambiguous HMRC period key')
  }
  return rows.filter(row => row.status === 'O' && row.end < today)
    .sort((a, b) => a.end.localeCompare(b.end))
}

// The GB working paper keeps the sign of box 5. HMRC infers direction from
// boxes 3 and 4. Validate the totals in pence before dropping that sign.
function pence(value: number | undefined) {
  if (value !== undefined && Math.abs(value) <= 9_999_999_999_999.99) {
    const minor = Math.round(value * 100)
    if (minor / 100 === value) return minor
  }
  throw new Error('Expected a VAT amount with at most two decimal places')
}

function wholePounds(value: number | undefined) {
  if (value === undefined || !Number.isInteger(value) || Math.abs(value) > 9_999_999_999_999) {
    throw new Error('Expected a whole-pound value in VAT boxes 6 to 9')
  }
  return value
}

export function vatFigures(boxes: Readonly<Record<string, number>>) {
  const sales = pence(boxes.box1_vat_due_sales)
  const acquisitions = pence(boxes.box2_vat_due_acquisitions)
  const total = pence(boxes.box3_total_vat_due)
  const reclaimed = pence(boxes.box4_vat_reclaimed)
  const balance = pence(boxes.box5_net_vat)
  if (total !== sales + acquisitions || balance !== total - reclaimed) {
    throw new Error('Inconsistent VAT totals in boxes 3 or 5')
  }
  if (Math.abs(balance) > 9_999_999_999_999) throw new Error('VAT balance exceeds the HMRC limit')
  return Object.freeze({
    vatDueSales: sales / 100,
    vatDueAcquisitions: acquisitions / 100,
    totalVatDue: total / 100,
    vatReclaimedCurrPeriod: reclaimed / 100,
    netVatDue: Math.abs(balance) / 100,
    totalValueSalesExVAT: wholePounds(boxes.box6_total_sales_ex_vat),
    totalValuePurchasesExVAT: wholePounds(boxes.box7_total_purchases_ex_vat),
    totalValueGoodsSuppliedExVAT: wholePounds(boxes.box8_eu_supplies_xi),
    totalAcquisitionsExVAT: wholePounds(boxes.box9_eu_acquisitions_xi),
  })
}

export type VatFigures = ReturnType<typeof vatFigures>

const receipt = z.object({
  processingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/)
    .refine(value => isValidIsoDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value))),
  formBundleNumber: z.string().regex(/^\d{12}$/),
  paymentIndicator: z.enum(['DD', 'BANK']).optional(),
  chargeRefNumber: z.string().regex(/^[A-Za-z0-9]{1,16}$/).optional(),
})

export function receiptEvidence(body: unknown, headers: Headers) {
  const fields = z.record(z.unknown()).safeParse(body)
  const kept: Record<string, string> = {}
  if (fields.success) {
    for (const [key, schema] of Object.entries(receipt.shape)) {
      const value = schema.safeParse(fields.data[key])
      if (value.success && value.data) kept[key] = value.data
    }
  }
  return { ...kept, ...receiptHeaders(headers) }
}

export function vatReceipt(body: unknown, headers: Headers) {
  const result = receipt.safeParse(body)
  if (!result.success) return undefined
  return {
    ...result.data,
    ...receiptHeaders(headers),
  }
}
