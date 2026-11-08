import type { IconName } from '../../primitives/icons'
import type { MockNode } from './mock-types'

type HeaderAction = {
  icon: Extract<IconName, 'plus' | 'cloudUpload' | 'checklist' | 'eye' | 'download' | 'arrowRight'>
  labelKey?: string
}
const actions: Record<string, HeaderAction> = {
  button_6420: { icon: 'plus', labelKey: 'newAccount' },
  button_6764: { icon: 'plus', labelKey: 'newInvoice' },
  button_7068: { icon: 'cloudUpload', labelKey: 'addReceipt' },
  button_5136: { icon: 'cloudUpload', labelKey: 'addReceipts' },
  button_7247: { icon: 'plus', labelKey: 'newSchedule' },
  button_6713: { icon: 'checklist', labelKey: 'reconcile' },
  button_7124: { icon: 'plus', labelKey: 'newSupplier' },
  button_7377: { icon: 'plus', labelKey: 'newTemplate' },
  button_6170: { icon: 'plus', labelKey: 'newTransaction' },
  'receipt-original-view': { icon: 'eye' }, 'receipt-original-download': { icon: 'download' },
}

/** IDs and action contracts describe meaning; translated button text never decides behavior. */
export const financeHeaderAction = (node: MockNode): HeaderAction => {
  if (node.id.startsWith('receipt-original-open:')) return { icon: 'eye' }
  return actions[node.id] ?? { icon: 'arrowRight' }
}

export const financeHeaderAssistant = (node: MockNode): boolean =>
  Boolean(node.interaction?.some(action => action.type === 'set_state'
    && action.stateKey === 'finance_task' && action.value === 'Ask agent'))
