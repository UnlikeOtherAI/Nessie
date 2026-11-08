import type { IconName } from '../../primitives/icons'
import type { MockNode } from './mock-types'

type HeaderAction = {
  icon: Extract<IconName, 'plus' | 'cloudUpload' | 'checklist' | 'eye' | 'download' | 'arrowLeft' | 'arrowRight'
    | 'pencil' | 'check' | 'archive' | 'trash' | 'refresh'>
  labelKey?: string
}
const intentIcons: Record<NonNullable<MockNode['headerAction']>, HeaderAction['icon']> = {
  create: 'plus', upload: 'cloudUpload', open: 'eye', download: 'download', edit: 'pencil',
  save: 'check', archive: 'archive', delete: 'trash', retry: 'refresh',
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
const labelIcons: Record<string, HeaderAction['icon']> = {
  'intakeFiles.viewOriginal': 'eye', 'intakeFiles.downloadOriginal': 'download',
  'intakeFiles.previousPage': 'arrowLeft', 'intakeFiles.nextPage': 'arrowRight',
}

/** IDs and action contracts describe meaning; translated button text never decides behavior. */
export const financeHeaderAction = (node: MockNode): HeaderAction => {
  if (node.headerAction) return { ...actions[node.id], icon: intentIcons[node.headerAction] }
  if (node.id.startsWith('receipt-original-open:')) return { icon: 'eye' }
  const keyedIcon = typeof node.props?.labelKey === 'string' ? labelIcons[node.props.labelKey] : undefined
  if (keyedIcon) return { icon: keyedIcon }
  return actions[node.id] ?? { icon: 'arrowRight' }
}

export const financeHeaderAssistant = (node: MockNode): boolean =>
  Boolean(node.interaction?.some(action => action.type === 'set_state'
    && action.stateKey === 'finance_task' && action.value === 'Ask agent'))
