import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import { updateHome, type HomeEditor } from './home-model'
import { commitReceipt, discardReceiptDraft, editReceiptField, receiptDraftValues, receiptFields,
  receiptIdForScreen } from './receipt-editor'
import { getReceipt, updateReceiptDomain } from './receipt-model'
import { invoiceEditorScreens, invoiceFieldValues, reduceInvoiceEditor, setInvoiceField } from './invoice-editor'
import { updateBusiness } from './business-model'
import { publishBusinessState } from './business-record'
import { mapFinanceScreen, replaceFinanceBody } from './finance-records'
import type { MockNode, MockScreen } from './mock-types'

const offlineFields: Record<string, string> = { input_2407: 'total', select_2408: 'category' }
export const homeRecoveryEditor = (session: FinanceSession, screen: string): HomeEditor | undefined =>
  receiptFields[screen] ? { kind: 'receipt', id: receiptIdForScreen(screen, session), screen }
    : invoiceEditorScreens.includes(screen) ? { kind: 'invoice', id: 'inv015', screen } : undefined
const receiptSession = (session: FinanceSession, editor: HomeEditor): FinanceSession =>
  updateReceiptDomain(session, { selectedId: editor.id })
export const recoveryFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  const target = session.records.home.recovery
  if (screen !== 'offline' || !target) return undefined
  if (target.kind === 'invoice') return setInvoiceField(session, target.screen, id, value)
  const key = offlineFields[id]
  const field = Object.keys(receiptFields[target.screen] ?? {})
    .find(name => receiptFields[target.screen]![name] === key)
  return field ? editReceiptField(receiptSession(session, target), target.screen, field, value) : undefined
}
export const recoveryFieldValues = (session: FinanceSession, screen: string): Record<string, string> => {
  const target = session.records.home.recovery
  if (screen !== 'offline' || !target) return {}
  if (target.kind === 'invoice') return invoiceFieldValues(target.screen, session)
  const values = receiptDraftValues(target.screen, receiptSession(session, target))
  return { input_2407: values.total, select_2408: values.category }
}
export const reduceHomeRecovery = (command: FinanceCommand, result: FinanceTransition,
  previous: FinanceSession): FinanceTransition => {
  let { session, destination } = result
  const { screen, nodeId = '' } = command
  if (['team_switch', 'offline'].includes(destination ?? '') && !['team_switch', 'offline'].includes(screen)) {
    session = updateHome(session, { recovery: homeRecoveryEditor(previous, screen) })
  }
  const target = session.records.home.recovery
  if (!target || !['team_switch', 'offline'].includes(screen)) return { session, destination }
  const save = screen === 'team_switch' ? nodeId === 'button_2412' : nodeId === 'button_2409'
  const discard = screen === 'team_switch' && nodeId === 'button_1747'
  const keep = screen === 'team_switch' ? ['button_8439', 'button_1746'].includes(nodeId)
    : ['button_8464', 'button_2410'].includes(nodeId)
  if (!save && !discard && !keep) return { session, destination }
  if (target.kind === 'receipt') {
    const scoped = receiptSession(session, target)
    if (!getReceipt(scoped, target.id) || getReceipt(scoped, target.id)?.status === 'Deleted') {
      return { session: updateHome(session, { recovery: undefined }), destination: 'receipt_deleted' }
    }
    if (save) {
      const committed = commitReceipt(scoped, target.screen, false)
      session = committed.session
      if (!committed.ok) return { session, destination: screen === 'offline' ? 'offline' : target.screen }
    } else if (discard) session = discardReceiptDraft(scoped, target.id)
    else session = scoped
  } else if (save || discard) {
    const result = reduceInvoiceEditor({ screen: target.screen, nodeId: save ? 'button_942' : 'finance-discard-invoice',
      actions: [] }, { session: updateBusiness(session, { error: undefined }), destination: target.screen })
    session = publishBusinessState(result.session)
    if (session.records.business.error) return { session, destination: screen === 'offline' ? 'offline' : target.screen }
  }
  destination = keep ? target.screen : screen === 'team_switch' ? 'team_other' : 'receipt_saved'
  if (target.kind === 'invoice' && screen === 'offline' && save) destination = 'invoice_015_current'
  return { session: updateHome(session, { recovery: undefined }), destination }
}

export const projectHomeRecovery = (screen: MockScreen, id: string, session: FinanceSession,
  screens: Record<string, MockScreen>): MockScreen => {
  if (!['offline', 'team_switch'].includes(id)) return screen
  const target = session.records.home.recovery
  const control = (nodeId: string, key: string, route: string): MockNode => ({ id: nodeId, component: 'button',
    props: { labelKey: key }, interaction: [{ type: 'navigation', targetRoute: route }] })
  if (!target) {
    if (id === 'team_switch' && session.records.business.recoveryOrigin) return screen
    return replaceFinanceBody(screen, id === 'team_switch'
      ? [control('home-switch-retail', 'home.openRetail', 'team_other')]
      : [{ id: 'home-no-recovery', component: 'paragraph', props: { textKey: 'home.noRecovery' } },
        control('home-return-receipts', 'home.openReceipts', 'receipts')])
  }
  const values = target.kind === 'receipt' ? receiptDraftValues(target.screen, receiptSession(session, target)) : undefined
  const reference = values ? `${values.supplier} · ${values.reference} · ${values.currency.slice(0, 3)}`
    : session.records.business.invoiceDraft.reference
  screen = mapFinanceScreen(screen, node => node.component === 'heading' && node.props?.level === 1 ? {
    ...node, props: { ...node.props, text: reference },
  } : node.props?.label === 'Back' ? { ...node, interaction: [{ type: 'navigation', targetRoute: target.screen }] } : node)
  if (id === 'team_switch') return replaceFinanceBody(screen, [
    { id: 'home-recovery-body', component: 'paragraph', props: { textKey: 'home.switchEdits', textValues: { name: reference } } },
    control('button_1746', 'receipts.keepEditing', target.screen),
    control('button_1747', 'home.discardSwitch', 'team_other'),
    { ...control('button_2412', 'home.saveSwitch', 'team_other'), props: { labelKey: 'home.saveSwitch', variant: 'primary' } },
  ])
  const errors = target.kind === 'receipt' ? session.records.receipts.drafts[target.id]?.errors : undefined
  const body: MockNode[] = [{ id: 'home-offline-help', component: 'alert', props: {
    textKey: 'home.unsaved', textValues: { name: reference }, variant: 'warning' } }]
  if (values) body.push({ id: 'input_2407', component: 'input', props: { labelKey: 'home.total', value: values.total,
    ...errors?.total ? { errorKey: `receipts.validation.${errors.total}` } : {} } },
  { id: 'select_2408', component: 'select', props: { labelKey: 'home.category', value: values.category,
    options: [...new Set([values.category,
      ...session.records.categories.filter(item => !item.archived).map(item => item.name)])] } })
  else {
    const visit = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => node.pane ? []
      : ['input', 'select', 'textarea'].includes(node.component) ? [node] : visit(node.children ?? []))
    body.push(...visit(screens[target.screen]?.content ?? []))
    if (session.records.business.error) body.push({ id: 'home-offline-invalid', component: 'alert', props: {
      textKey: `validation.${session.records.business.error}`, variant: 'error' } })
  }
  body.push({ ...control('button_2409', 'home.retrySave', target.screen), props: { labelKey: 'home.retrySave', variant: 'primary' } },
    control('button_2410', 'receipts.keepEditing', target.screen))
  return replaceFinanceBody(screen, body)
}
