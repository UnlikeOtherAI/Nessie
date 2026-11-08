import { financeButton, financeMoney, financeParagraph, financeRecordRow, mapFinanceScreen, replaceFinanceBody,
  type FinanceSession } from './finance-records'
import { fileDraft } from './receipt-files'
import { retailReceiptSession } from './retail-record'
import { ledgerMinor } from './ledger-model'
import type { MockNode, MockScreen } from './mock-types'

const text = (id: string, key: string, values?: Record<string, unknown>): MockNode => ({ id, component: 'paragraph',
  props: { textKey: `home.${key}`, textValues: values } })
const control = (id: string, key: string, route: string, primary = false): MockNode => ({ ...financeButton(id, '', route),
  props: { labelKey: key, variant: primary ? 'primary' : 'secondary' }, taskDismiss: key === 'cancel' })
const group = (id: string, children: MockNode[]): MockNode => ({ id, component: 'section', layout: { separators: 'between' }, children })
const facts = (id: string, rows: [string, string][], numericRows: number[] = []): MockNode => ({ id, component: 'table',
  presentation: { kind: 'facts', label: 'label', value: 'value', numericRows }, props: {
    columns: [{ key: 'label', label: '' }, { key: 'value', label: '' }],
    rows: rows.map(([key, value]) => ({ labelKey: `home.${key}`, value })),
  } })
const fields = { 'retail-supplier': ['supplier', 'home.supplier'], 'retail-date': ['date', 'home.date'],
  'retail-total': ['total', 'home.total'], 'retail-currency': ['currency', 'home.currency'],
  'retail-category': ['category', 'home.category'] } as const
const configuredEmptyPages: Record<string, string> = { retail_transactions: 'noTransactions', retail_invoices: 'noInvoices',
  retail_suppliers: 'noSuppliers', retail_schedules: 'noSchedules', retail_reports: 'noReports' }

export const projectRetailRecord = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const retail = session.records.home.retail
  const currency = retail.currency ?? 'GBP', receipt = retail.receipts.byId[retail.receipts.selectedId]
  const account = retail.accounts[retail.selectedAccountId ?? '']
  let screen = mapFinanceScreen(source, node => {
    if (id === 'retail_account_new' && retail.error?.key === 'retailAccount' && retail.error.screen === id) {
      const draft = retail.accountDraft
      const errorKey = node.id === 'input_3614' && !draft?.name.trim() ? 'receipts.validation.required'
        : node.id === 'input_3616' && draft && ledgerMinor(draft.opening, draft.currency) === undefined
          ? 'ledgerValidation.amount' : undefined
      if (errorKey) return { ...node, props: { ...node.props, errorKey } }
    }
    if (id === 'retail_account_new' && node.id === 'select_3615') return { ...node,
      props: { ...node.props, options: ['GBP', 'EUR', 'CZK'] } }
    if (id === 'retail_account' && node.component === 'heading' && node.props?.level === 1 && account) return {
      ...node, props: { ...node.props, text: account.name },
    }
    if (['retail_receipt_review', 'retail_receipt_ready'].includes(id) && receipt
      && node.component === 'heading' && node.props?.level === 1) return { ...node,
      props: { ...node.props, text: receipt.values.reference } }
    if (node.props?.label === 'Back' && ['retail_receipt_ready', 'retail_receipt_review', 'retail_account'].includes(id)) {
      return { ...node, interaction: [{ type: 'navigation', targetRoute: id === 'retail_account' ? 'retail_accounts' : 'retail_receipts' }] }
    }
    return node
  })
  if (id === 'retail_account_new' || id === 'retail_setup') {
    const body = screen.content.slice(2)
    screen = { ...screen, content: [...screen.content.slice(0, 2), ...body, control('retail-cancel', 'cancel',
      id === 'retail_account_new' ? retail.accountOrigin ?? 'retail_accounts' : 'retail_preferences')] }
  }
  if (id === 'retail_configured' || id === 'retail_empty' && retail.currency) return replaceFinanceBody(screen, [
    text('retail-configured-currency', 'retailCurrency', { currency }),
    ...Object.keys(retail.accounts).length ? [control('retail-open-accounts', 'home.openAccounts', 'retail_accounts')] : [],
    control('button_3612', 'home.addAccount', 'retail_account_new', true),
    control('button_3613', 'home.addReceipt', 'retail_capture'),
  ])
  if (id === 'retail_preferences' && retail.currency) return replaceFinanceBody(screen, [
    text('retail-preference-currency', 'retailCurrency', { currency }), control('retail-edit-currency', 'home.editCurrency', 'retail_setup'),
  ])
  if (retail.currency && configuredEmptyPages[id]) return replaceFinanceBody(screen, [
    text(`retail-empty-${id}`, configuredEmptyPages[id]),
  ])
  if (id === 'retail_accounts' && retail.currency) return replaceFinanceBody(screen, [
    ...Object.keys(retail.accounts).length
      ? [group('retail-accounts', Object.values(retail.accounts).map(item => financeRecordRow(`retail-account:${item.id}`,
        item.name, item.currency, financeMoney(item.opening, item.currency), 'retail_account')))]
      : [text('retail-accounts-empty', 'noAccounts')],
    control('button_3632', 'home.addAccount', 'retail_account_new', true),
  ])
  if (id === 'retail_account' && account) return replaceFinanceBody(screen, [
    facts('retail-account-values', [['accountName', account.name], ['accountCurrency', account.currency],
      ['openingBalance', financeMoney(account.opening, account.currency)]], [2]),
    text('retail-opening-basis', 'openingOnly'), control('button_3619', 'home.openAccounts', 'retail_accounts'),
  ])
  if (id === 'retail_capture') {
    const draft = fileDraft(retailReceiptSession(session), id)
    return replaceFinanceBody(screen, [text('retail-capture-help', 'retailCaptureHelp'), {
      id: 'upload_3621', component: 'upload', props: { labelKey: 'home.chooseOriginal',
        accept: '.pdf,.png,.jpg,.jpeg', multiple: false },
    }, ...draft?.choices.map((choice, index) => financeParagraph(`retail-file-${index}`, choice.source.filename)) ?? [],
    control('button_3622', 'home.reviewReceipt', 'retail_receipt_review', true), control('retail-cancel-capture', 'cancel', 'retail_receipts')])
  }
  if (id === 'retail_receipts' && retail.currency) return replaceFinanceBody(screen, [
    ...Object.keys(retail.receipts.byId).length
      ? [group('retail-receipts', Object.values(retail.receipts.byId).map(item => financeRecordRow(`retail-receipt:${item.id}`,
        item.values.reference, `${item.status} · ${item.values.supplier}`, item.values.total
          ? financeMoney(item.values.total, item.values.currency) : '—',
        item.status === 'Ready' ? 'retail_receipt_ready' : 'retail_receipt_review')))]
      : [text('retail-receipts-empty', 'noReceipts')],
    control('button_3633', 'home.addReceipt', 'retail_capture', true),
  ])
  if (['retail_receipt_review', 'retail_receipt_ready'].includes(id) && receipt) {
    const draft = retail.receipts.drafts[receipt.id]
    const values = receipt.status === 'Ready' ? receipt.values : draft?.values ?? receipt.values
    const body: MockNode[] = [{ id: 'retail-receipt-status', component: 'badge', props: { text: receipt.status } },
      financeParagraph('retail-receipt-filename', receipt.sources.find(item => item.id === receipt.sourceId)?.filename ?? ''),
      control('retail-original-view', 'intakeFiles.viewOriginal', id),
      control('retail-original-download', 'intakeFiles.downloadOriginal', id)]
    if (receipt.status === 'Ready') body.push(facts('retail-receipt-values', [
      ['supplier', values.supplier], ['date', values.date], ['category', values.category],
      ['currency', values.currency], ['total', financeMoney(values.total, values.currency)],
    ], [4]),
    text('retail-receipt-no-cash', 'receiptNoCash'))
    else {
      body.push(text('retail-review-help', 'retailReviewHelp'), ...Object.entries(fields).map(([fieldId, [field, labelKey]]) => ({
        id: fieldId, component: field === 'currency' || field === 'category' ? 'select' : 'input', props: {
          labelKey, value: values[field], inputType: field === 'date' ? 'date' : 'text',
          ...field === 'currency' ? { options: ['GBP', 'EUR', 'CZK'] } : field === 'category'
            ? { options: ['Travel', 'Office supplies', 'Meals', 'Utilities'] } : {},
          ...draft?.errors[field] ? { errorKey: `receipts.validation.${draft.errors[field]}` } : {},
        },
      })), control('button_3625', 'home.markReady', 'retail_receipt_ready', true),
      control('retail-discard-review', 'discardChanges', 'retail_receipts'))
    }
    body.push(control('retail-receipt-return', 'home.openReceipts', 'retail_receipts'))
    return replaceFinanceBody(screen, body)
  }
  return screen
}
