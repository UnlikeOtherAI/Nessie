import { receiptDecimal, roundReceiptMinor } from './receipt-decimal'

/** Explicit document choices, never a policy inferred from currency or a supplier's location. */
export const invoiceTaxChoices = ['20% VAT', '5% VAT', '21% VAT', '12% VAT',
  'Zero rated', 'Exempt', 'Outside scope', 'Reverse charge']
export const taxTreatmentKeys: Record<string, string> = {
  'Use team default': 'taxTreatments.teamDefault', 'Standard VAT': 'taxTreatments.rate20',
  '20% VAT': 'taxTreatments.rate20', '5% VAT': 'taxTreatments.rate5',
  '21% VAT': 'taxTreatments.rate21', '12% VAT': 'taxTreatments.rate12',
  'Zero rated': 'taxTreatments.zero', Exempt: 'taxTreatments.exempt',
  'Outside scope': 'taxTreatments.outside', 'Reverse charge': 'taxTreatments.reverse',
}
const aliases: Record<string, string> = { 'Standard VAT': '20', 'Zero rated': '0', Exempt: '0',
  'Outside scope': '0', 'Reverse charge': '0' }
export const taxRateText = (choice: string): string | undefined =>
  aliases[choice] ?? /^(\d+(?:\.\d{1,4})?)%(?: VAT)?$/.exec(choice)?.[1]

/** Calculate from the once-rounded line net in minor units, then round the tax once. */
export const lineTaxMinor = (net: number, choice: string): number | undefined => {
  if (!Number.isSafeInteger(net) || net < 0) return undefined
  const text = taxRateText(choice), rate = text === undefined ? undefined : receiptDecimal(text, 4)
  if (!rate || rate.numerator > 100n * rate.denominator) return undefined
  return roundReceiptMinor(BigInt(net) * rate.numerator, 100n * rate.denominator)
}
