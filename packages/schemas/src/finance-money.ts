import { z } from 'zod'

/** Arithmetic support only; this catalogue does not authorise legal issuance or provider writes. */
export const FINANCE_CURRENCY_CATALOGUE_VERSION = 'finance-currencies-v2' as const
const originalCurrencies = z.enum(['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'])
export const FinanceCurrencyCatalogueVersionSchema = z.enum(['finance-currencies-v1', FINANCE_CURRENCY_CATALOGUE_VERSION])
export const FINANCE_MONEY_POLICY_VERSION = 'finance-line-half-up-v1' as const
export const FINANCE_CURRENCY_PRECISION = Object.freeze({
  GBP: 2, EUR: 2, USD: 2, CZK: 2, JPY: 0, KWD: 3, PLN: 2, HUF: 2, RON: 2, DKK: 2, SEK: 2, BGN: 2,
})
export const FINANCE_DECIMAL_LIMITS = Object.freeze({
  amountIntegerDigits: 18, quantityIntegerDigits: 12, quantityScale: 6, unitPriceScale: 8,
  percentageScale: 6, maxLines: 1000, maxTaxComponents: 10, maxAmounts: 10000,
})

export const FinanceCurrencySchema = z.enum([...originalCurrencies.options, 'PLN', 'HUF', 'RON', 'DKK', 'SEK', 'BGN'])
export type FinanceCurrency = z.infer<typeof FinanceCurrencySchema>

/** Keep the recorded arithmetic contract reproducible when an existing draft or issued document is replayed. */
export function financeCurrencyCatalogueFor(currency: FinanceCurrency) {
  return originalCurrencies.safeParse(currency).success ? 'finance-currencies-v1' as const : FINANCE_CURRENCY_CATALOGUE_VERSION
}

function decimalString(integerDigits: number, scale: number, signed = false) {
  return z.string().max(integerDigits + scale + 2).superRefine((value, ctx) => {
    if (!/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$(?![\s\S])/.test(value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Expected an ungrouped decimal string' })
      return
    }
    const negative = value.startsWith('-')
    const [whole = '', fraction = ''] = (negative ? value.slice(1) : value).split('.')
    if (whole.length > integerDigits || fraction.length > scale || (negative && !signed)
      || (negative && BigInt(whole + fraction) === 0n)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Unsupported decimal sign, scale or range' })
    }
  })
}

/** Signed values support reporting; invoices, credits and allocations use positive magnitudes. */
export const FinanceAmountSchema = decimalString(FINANCE_DECIMAL_LIMITS.amountIntegerDigits, 3, true)
export const FinanceNonnegativeAmountSchema = decimalString(FINANCE_DECIMAL_LIMITS.amountIntegerDigits, 3)
export const FinanceQuantitySchema = decimalString(12, 6).refine((value) => /[1-9]/.test(value),
  'Quantity must be positive')
export const FinanceUnitPriceSchema = decimalString(18, 8)
export const FinancePercentageSchema = decimalString(3, 6).refine((value) => {
  if (value.length > 10 || !/^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$(?![\s\S])/.test(value)) return false
  const [whole = '', fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(6, '0')) <= 100000000n
}, 'Percentage must be between zero and 100')

export const FinanceMoneySchema = z.object({
  currency: FinanceCurrencySchema,
  amount: FinanceAmountSchema,
}).strict().superRefine(({ currency, amount }, ctx) => {
  if ((amount.split('.')[1]?.length ?? 0) > FINANCE_CURRENCY_PRECISION[currency]) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['amount'], message: 'Unsupported currency precision' })
  }
})
export type FinanceMoney = z.infer<typeof FinanceMoneySchema>

const componentId = z.string().min(1).max(100)
const taxRate = z.object({ componentId, ratePercent: FinancePercentageSchema }).strict()
export const FinanceLineTaxSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('none') }).strict(),
  z.object({ mode: z.literal('exclusive'), components: z.array(taxRate).min(1).max(10) }).strict(),
  // One inclusive tax has an exact gross-minus-tax net; multiple inclusive residuals are unsupported.
  z.object({ mode: z.literal('inclusive'), components: z.array(taxRate).length(1) }).strict(),
])
export const FinanceLineInputSchema = z.object({
  lineId: componentId,
  quantity: FinanceQuantitySchema,
  unitPrice: FinanceUnitPriceSchema,
  discountPercent: FinancePercentageSchema,
  tax: FinanceLineTaxSchema,
}).strict()
export type FinanceLineInput = z.infer<typeof FinanceLineInputSchema>
export const FinanceInvoiceCalculationInputSchema = z.object({
  policyVersion: z.literal(FINANCE_MONEY_POLICY_VERSION),
  currency: FinanceCurrencySchema,
  lines: z.array(FinanceLineInputSchema).min(1).max(FINANCE_DECIMAL_LIMITS.maxLines),
}).strict()
export type FinanceInvoiceCalculationInput = z.infer<typeof FinanceInvoiceCalculationInputSchema>

export const FinanceTaxComponentAmountSchema = z.object({
  componentId, amount: FinanceNonnegativeAmountSchema,
}).strict()
export const FinanceAcceptedLineSchema = z.object({
  lineId: componentId,
  netAmount: FinanceNonnegativeAmountSchema,
  taxComponents: z.array(FinanceTaxComponentAmountSchema).max(FINANCE_DECIMAL_LIMITS.maxTaxComponents),
  grossAmount: FinanceNonnegativeAmountSchema,
}).strict()
export type FinanceAcceptedLine = z.infer<typeof FinanceAcceptedLineSchema>
export type FinanceTaxComponentAmount = z.infer<typeof FinanceTaxComponentAmountSchema>
export type FinanceInvoiceCalculation = {
  policyVersion: typeof FINANCE_MONEY_POLICY_VERSION
  currencyCatalogueVersion: z.infer<typeof FinanceCurrencyCatalogueVersionSchema>
  currency: FinanceCurrency
  precision: number
  lines: FinanceAcceptedLine[]
  netAmount: string
  taxAmount: string
  grossAmount: string
}

/** Already-issued correction magnitudes, including unallocated/refunded credits, stay cumulative. */
export const FinanceLineCreditInputSchema = z.object({
  policyVersion: z.literal(FINANCE_MONEY_POLICY_VERSION),
  currency: FinanceCurrencySchema,
  originalLine: FinanceAcceptedLineSchema,
  creditedNetAmount: FinanceNonnegativeAmountSchema,
  creditedTaxComponents: z.array(FinanceTaxComponentAmountSchema).max(FINANCE_DECIMAL_LIMITS.maxTaxComponents),
  netAmount: FinanceNonnegativeAmountSchema,
}).strict()
export type FinanceLineCreditInput = z.infer<typeof FinanceLineCreditInputSchema>
export type FinanceLineCreditCalculation = {
  policyVersion: typeof FINANCE_MONEY_POLICY_VERSION
  currency: FinanceCurrency
  line: FinanceAcceptedLine
  cumulativeNetAmount: string
  cumulativeTaxComponents: FinanceTaxComponentAmount[]
  remainingNetAmount: string
  remainingTaxComponents: FinanceTaxComponentAmount[]
}

const moneyList = z.array(FinanceMoneySchema).max(FINANCE_DECIMAL_LIMITS.maxAmounts)
export const FinanceBalanceInputSchema = z.object({
  issued: FinanceMoneySchema, allocatedPayments: moneyList, allocatedCredits: moneyList,
}).strict()
export type FinanceBalanceInput = z.infer<typeof FinanceBalanceInputSchema>
export const FinanceSourceAvailabilityInputSchema = z.object({
  source: FinanceMoneySchema, allocations: moneyList, refunds: moneyList,
}).strict()
export type FinanceSourceAvailabilityInput = z.infer<typeof FinanceSourceAvailabilityInputSchema>
export const FinanceAllocationInputSchema = z.object({
  sourceAvailable: FinanceMoneySchema, destinationOutstanding: FinanceMoneySchema, amount: FinanceMoneySchema,
}).strict()
export type FinanceAllocationInput = z.infer<typeof FinanceAllocationInputSchema>
export type FinanceAllocationCalculation = { sourceRemaining: FinanceMoney; destinationRemaining: FinanceMoney }
