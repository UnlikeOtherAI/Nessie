import {
  financeCurrencyCatalogueFor, FINANCE_MONEY_POLICY_VERSION, FinanceInvoiceCalculationInputSchema,
  type FinanceAcceptedLine, type FinanceCurrency, type FinanceInvoiceCalculation, type FinanceInvoiceCalculationInput,
  type FinanceLineInput,
} from '@nessie/schemas/finance-money'
import {
  amountString, decimalUnits, getFinanceCurrencyPrecision, readFinanceInput, requireUniqueIds, roundHalfUp,
} from './exact.js'

const PERCENT = 100000000n
const EXTENSION_SCALE = 10n ** 14n // quantity: six places; unit price: eight places

function calculateLine(currency: FinanceCurrency, line: FinanceLineInput): FinanceAcceptedLine {
  const factor = 10n ** BigInt(getFinanceCurrencyPrecision(currency))
  const extension = decimalUnits(line.quantity, 6) * decimalUnits(line.unitPrice, 8)
  const discount = decimalUnits(line.discountPercent, 6)
  // Discount the exact extension once, then accept the rounded currency amount before tax.
  const base = roundHalfUp(extension * (PERCENT - discount) * factor, EXTENSION_SCALE * PERCENT)
  const components = line.tax.mode === 'none' ? [] : line.tax.components
  requireUniqueIds(components.map((component) => component.componentId))
  const taxUnits = components.map((component) => {
    const rate = decimalUnits(component.ratePercent, 6)
    const denominator = line.tax.mode === 'inclusive' ? PERCENT + rate : PERCENT
    return { componentId: component.componentId, units: roundHalfUp(base * rate, denominator) }
  })
  const tax = taxUnits.reduce((sum, component) => sum + component.units, 0n)
  const net = line.tax.mode === 'inclusive' ? base - tax : base
  const gross = net + tax
  return {
    lineId: line.lineId,
    netAmount: amountString(currency, net),
    taxComponents: taxUnits.map((component) => ({
      componentId: component.componentId, amount: amountString(currency, component.units),
    })),
    grossAmount: amountString(currency, gross),
  }
}

/** Jurisdiction-neutral preview only: sum accepted, rounded lines; no document residual or legal issuance. */
export function calculateFinanceInvoice(input: FinanceInvoiceCalculationInput): FinanceInvoiceCalculation {
  const parsed = readFinanceInput(FinanceInvoiceCalculationInputSchema, input)
  requireUniqueIds(parsed.lines.map((line) => line.lineId))
  const lines = parsed.lines.map((line) => calculateLine(parsed.currency, line))
  let net = 0n
  let gross = 0n
  for (const line of lines) {
    net += decimalUnits(line.netAmount, getFinanceCurrencyPrecision(parsed.currency))
    gross += decimalUnits(line.grossAmount, getFinanceCurrencyPrecision(parsed.currency))
  }
  return {
    policyVersion: FINANCE_MONEY_POLICY_VERSION,
    currencyCatalogueVersion: financeCurrencyCatalogueFor(parsed.currency),
    currency: parsed.currency,
    precision: getFinanceCurrencyPrecision(parsed.currency),
    lines,
    netAmount: amountString(parsed.currency, net),
    taxAmount: amountString(parsed.currency, gross - net),
    grossAmount: amountString(parsed.currency, gross),
  }
}
