import { EU_UK_COUNTRY_CODES } from '@nessie/schemas/finance-entities'
import type { CountryTaxCalculationRequest, CountryTaxCalculationResult } from '@nessie/schemas/finance-country-tax'
import { assertValidInvoiceVatTreatment, isValidIsoDate, normalizeTransactionsToFunctional } from './period-and-fx.js'
import type { CountryJurisdictionSpec } from './types.js'

export class GbVatInputError extends Error {}

function check(ok: boolean, message: string): asserts ok {
  if (!ok) throw new GbVatInputError(message)
}

const eu = new Set<string>(EU_UK_COUNTRY_CODES.filter(code => code !== 'GB'))

function pence(value: number) {
  const n = Math.round(value * 100)
  check(Number.isSafeInteger(n) && n / 100 === value, 'invalid_gb_vat_precision')
  return BigInt(n)
}

function pounds(value: bigint) {
  check(Number.isSafeInteger(Number(value)), 'gb_vat_total_out_of_range')
  return Number(value) / 100
}

// Apply the same tie rule to a credit and its original. Retain pence until
// the box total is known, then truncate boxes 6–9 towards zero.
function percentage(amount: bigint, rate: number) {
  check(Number.isFinite(rate) && rate >= 0 && rate <= 100, 'invalid_vat_rate')
  const [integer, fraction = ''] = String(rate).split('.')
  check(!String(rate).includes('e'), 'invalid_vat_rate_precision')
  const denominator = 100n * 10n ** BigInt(fraction.length)
  const product = amount * BigInt(integer! + fraction)
  return (product + (product < 0 ? -1n : 1n) * (denominator / 2n)) / denominator
}

function documentVat(net: bigint, rate: number, recorded?: number) {
  const computed = percentage(net, rate)
  if (recorded === undefined) return computed
  const actual = pence(recorded)
  check(actual === 0n || (rate > 0 && actual * net > 0n), 'invalid_gb_vat_sign_or_rate')
  // A penny of invoice rounding can differ from the estimate. Larger
  // differences need a reconciliation, not an automatic correction.
  check(actual - computed <= 1n && computed - actual <= 1n, 'gb_vat_reconciliation_required')
  return actual
}

/** Standard invoice-basis working paper. See VAT Notice 700/12 §§3, 4.6. */
export function calculateGbVat(
  request: CountryTaxCalculationRequest, spec: CountryJurisdictionSpec,
): CountryTaxCalculationResult['vat'] {
  check(!request.gbVatScheme || request.gbVatScheme === 'standard', 'unsupported_gb_vat_scheme')
  function vatRecord<T extends { date: string; gbVatDate?: string }>(row: T) {
    check(isValidIsoDate(row.date), 'invalid_gb_document_date')
    return row.gbVatDate === undefined ? row : { ...row, date: row.gbVatDate }
  }
  const { invoices, receipts } = normalizeTransactionsToFunctional({
    ...request, invoices: request.invoices.map(vatRecord), receipts: request.receipts.map(vatRecord),
  }, spec,
    value => Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100)
  let output = 0n
  let reverse = 0n
  let acquisitionTax = 0n
  let input = 0n
  let sales = 0n
  let deemedSales = 0n
  let purchases = 0n
  let dispatches = 0n
  let acquisitions = 0n

  for (const item of invoices) {
    const net = pence(item.netAmount)
    const rate = item.vatRatePercent
    const standard = item.vatTreatment === 'domestic_standard'
    const reduced = item.vatTreatment === 'domestic_reduced'
    check(standard ? rate === 20 : reduced ? rate === 5 : [0, 5, 20].includes(rate), 'invalid_vat_rate')
    try { assertValidInvoiceVatTreatment(item) } catch { throw new GbVatInputError('invalid_vat_rate') }
    sales += net
    if (item.gbGoodsDispatchedFromNiToEu) {
      check(request.vatRegistered && item.vatTreatment === 'intra_eu_b2b'
        && eu.has(item.customerCountry.toUpperCase()), 'invalid_ni_goods_dispatch')
      dispatches += net
    }
    output += documentVat(net, request.vatRegistered && (standard || reduced) ? rate : 0, item.gbVatAmount)
  }
  for (const item of receipts) {
    const net = pence(item.netAmount)
    const kind = item.gbPurchaseTreatment
    check([0, 5, 20].includes(item.vatRatePercent), 'invalid_vat_rate')
    const reverseCharge = kind === 'domestic_reverse_charge' || kind === 'international_services' || kind === 'gold'
    check(item.reverseCharge === reverseCharge, 'gb_reverse_charge_treatment_required')
    purchases += net
    if (!request.vatRegistered) {
      check(!kind, 'gb_vat_registration_required')
      continue
    }
    const vat = documentVat(net, item.vatRatePercent, item.gbVatAmount)
    if (kind === 'ni_eu_acquisition') {
      check(eu.has(item.supplierCountry.toUpperCase()), 'invalid_ni_goods_acquisition')
      acquisitions += net
      acquisitionTax += vat
    } else if (reverseCharge || kind === 'postponed_import') {
      reverse += vat
      if (kind === 'international_services' || kind === 'gold') deemedSales += net
    }
    if (item.category !== 'entertainment_non_deductible') input += percentage(vat, item.vatDeductiblePercent)
  }
  const total = output + reverse + acquisitionTax
  return {
    standardRatePercent: spec.vat.standardRate, outputVat: pounds(output),
    reverseChargeOutputVat: pounds(reverse), deductibleInputVat: pounds(input),
    netVatPayable: pounds(total - input), totalTaxableSalesNet: pounds(sales), totalPurchasesNet: pounds(purchases),
    boxes: {
      box1_vat_due_sales: pounds(output + reverse),
      box2_vat_due_acquisitions: pounds(acquisitionTax),
      box3_total_vat_due: pounds(total),
      box4_vat_reclaimed: pounds(input),
      box5_net_vat: pounds(total - input),
      box6_total_sales_ex_vat: Number((sales + deemedSales) / 100n),
      box7_total_purchases_ex_vat: Number(purchases / 100n),
      box8_eu_supplies_xi: Number(dispatches / 100n),
      box9_eu_acquisitions_xi: Number(acquisitions / 100n),
    },
  }
}
