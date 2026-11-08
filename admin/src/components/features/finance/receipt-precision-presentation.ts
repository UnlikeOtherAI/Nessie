import { appendFinanceContent, financeButton, mapFinanceScreen, type FinanceSession } from './finance-records'
import { receiptForScreen } from './receipt-editor'
import { receiptMoney } from './receipt-model'
import type { MockScreen } from './mock-types'

const pages: Record<string, { input: string; help: string; recovery: string }> = {
  receipt_jpy: { input: 'input_2014', help: 'yen', recovery: 'receipt_precision_error' },
  receipt_kwd: { input: 'input_2004', help: 'dinar', recovery: 'kwd_precision_error' },
  receipt_precision_error: { input: 'input_2445', help: 'yen', recovery: 'receipt_precision_error' },
  kwd_precision_error: { input: 'input_3498', help: 'dinar', recovery: 'kwd_precision_error' },
}

/** Currency guidance and correction use the owning receipt's existing draft and validation. */
export const projectReceiptPrecision = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const page = pages[id]
  if (!page) return source
  const receipt = receiptForScreen(id, session)
  const error = session.records.receipts.drafts[receipt.id]?.errors.total
  let result = mapFinanceScreen(source, node => {
    if (id === page.recovery && node.component === 'button' && node.props?.label === 'Back') return { ...node,
      interaction: [{ type: 'navigation', targetRoute: page.help === 'yen' ? 'receipt_jpy' : 'receipt_kwd' }] }
    if (node.id === page.input) return { ...node, props: { ...node.props,
      helpKey: error === 'amount' ? undefined : `receiptPrecision.${page.help}`, ...error === 'amount'
        ? { errorKey: `receiptPrecision.${page.help}` } : {} } }
    if (['paragraph_2005', 'paragraph_2015'].includes(node.id)) return null
    if (['alert_3497', 'alert_2444'].includes(node.id)) return { ...node,
      props: { ...node.props, textKey: 'receiptPrecision.savedAmount',
        textValues: { amount: receiptMoney(receipt.values.total, receipt.values.currency) } } }
    if (node.id === 'button_3499' || node.id === 'button_2446') return { ...node,
      props: { ...node.props, labelKey: 'receiptPrecision.reviewAmount' } }
    return node
  })
  if (error === 'amount' && id !== page.recovery) result = appendFinanceContent(result, [{
    ...financeButton('receipt-precision-review', '', page.recovery),
    props: { labelKey: 'receiptPrecision.checkAmount', variant: 'secondary' },
  }])
  return result
}
