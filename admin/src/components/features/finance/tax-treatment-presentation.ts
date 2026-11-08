import { mapFinanceScreen, type FinanceSession } from './finance-records'
import { invoiceTaxChoices, taxTreatmentKeys } from './tax-treatment'
import { receiptLineValues } from './receipt-lines'
import type { MockScreen } from './mock-types'

/** Existing invoice, receipt and supplier controls share the same explicit choices and translations. */
export const projectTaxTreatments = (source: MockScreen, screen: string, session: FinanceSession): MockScreen =>
  mapFinanceScreen(source, node => {
  const invoice = ['select_939', 'select_2080', 'select_2087'].includes(node.id)
  const receiptLine = node.id === 'select_340'
  const defaults = ['supplier-tax-treatment', 'select_1124', 'select_1529'].includes(node.id)
  if (!invoice && !receiptLine && !defaults) return node
  const options = defaults ? ['Use team default', ...invoiceTaxChoices]
    : receiptLine ? ['Standard VAT', ...invoiceTaxChoices.filter(item => item !== '20% VAT')] : invoiceTaxChoices
  const current = receiptLine ? receiptLineValues(screen, session).select_340 : undefined
  return { ...node, props: { ...node.props,
    options: current && !options.includes(current) ? [...options, current] : options,
    optionKeys: taxTreatmentKeys } }
})
