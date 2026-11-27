import {
  FINANCE_MONEY_POLICY_VERSION, FinanceLineCreditInputSchema,
  type FinanceLineCreditCalculation, type FinanceLineCreditInput,
} from '@nessie/schemas/finance-money'
import {
  amountString, FinanceMoneyError, minorAmount, readFinanceInput, requireUniqueIds, roundHalfUp,
} from './exact.js'

/**
 * Correct immutable accepted post-discount components, never current rates or settlement balances.
 * Callers must re-read and lock cumulative issued credits in the eventual ledger transaction.
 */
export function calculateFinanceLineCredit(input: FinanceLineCreditInput): FinanceLineCreditCalculation {
  const parsed = readFinanceInput(FinanceLineCreditInputSchema, input)
  const { currency, originalLine } = parsed
  const originalNet = minorAmount(currency, originalLine.netAmount)
  const originalGross = minorAmount(currency, originalLine.grossAmount)
  const previousNet = minorAmount(currency, parsed.creditedNetAmount)
  const requestedNet = minorAmount(currency, parsed.netAmount)
  requireUniqueIds(originalLine.taxComponents.map((component) => component.componentId))
  requireUniqueIds(parsed.creditedTaxComponents.map((component) => component.componentId))
  const previous = new Map(parsed.creditedTaxComponents.map((component) => [
    component.componentId, minorAmount(currency, component.amount),
  ]))
  if (previous.size !== originalLine.taxComponents.length
    || originalLine.taxComponents.some((component) => !previous.has(component.componentId))) {
    throw new FinanceMoneyError('invalid_components')
  }
  const originalTaxes = originalLine.taxComponents.map((component) => ({
    componentId: component.componentId, units: minorAmount(currency, component.amount),
  }))
  const totalTax = originalTaxes.reduce((sum, component) => sum + component.units, 0n)
  if (originalNet + totalTax !== originalGross) throw new FinanceMoneyError('invalid_components')
  if (originalNet === 0n || requestedNet === 0n) throw new FinanceMoneyError('unsupported_correction_basis')
  const cumulativeNet = previousNet + requestedNet
  if (cumulativeNet > originalNet) throw new FinanceMoneyError('capacity_exceeded')
  const taxes = originalTaxes.map((component) => {
    const credited = previous.get(component.componentId)
    if (credited === undefined) throw new FinanceMoneyError('invalid_components')
    if (credited > component.units) throw new FinanceMoneyError('capacity_exceeded')
    const expectedPrevious = roundHalfUp(component.units * previousNet, originalNet)
    // A prior different policy/corrupt component cannot be hidden inside the next rounding remainder.
    if (credited !== expectedPrevious) throw new FinanceMoneyError('invalid_components')
    const cumulative = cumulativeNet === originalNet
      ? component.units : roundHalfUp(component.units * cumulativeNet, originalNet)
    return { componentId: component.componentId, units: cumulative - credited,
      cumulative, remaining: component.units - cumulative }
  })
  const tax = taxes.reduce((sum, component) => sum + component.units, 0n)
  return {
    policyVersion: FINANCE_MONEY_POLICY_VERSION,
    currency,
    line: {
      lineId: originalLine.lineId,
      netAmount: amountString(currency, requestedNet),
      taxComponents: taxes.map((component) => ({
        componentId: component.componentId, amount: amountString(currency, component.units),
      })),
      grossAmount: amountString(currency, requestedNet + tax),
    },
    cumulativeNetAmount: amountString(currency, cumulativeNet),
    cumulativeTaxComponents: taxes.map((component) => ({
      componentId: component.componentId, amount: amountString(currency, component.cumulative),
    })),
    remainingNetAmount: amountString(currency, originalNet - cumulativeNet),
    remainingTaxComponents: taxes.map((component) => ({
      componentId: component.componentId, amount: amountString(currency, component.remaining),
    })),
  }
}
