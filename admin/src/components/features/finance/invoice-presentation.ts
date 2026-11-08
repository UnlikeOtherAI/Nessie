import { selectInvoiceEditor, type Invoice } from './business-model'
import type { FinanceSession } from './finance-records'
import { financeButton, financeParagraph } from './finance-records'
import type { MockNode } from './mock-types'

const section = (id: string, key: string, children: MockNode[],
  values?: Record<string, unknown>, level = 2): MockNode => ({
  id, component: 'section', children: [{ id: `${id}-heading`, component: 'heading',
    props: { level, textKey: `invoicePresentation.${key}`, textValues: values } }, ...children],
})
const fieldRow = (id: string, children: MockNode[]): MockNode => ({ id, component: 'row', children })
const translatedAction = (id: string, key: string, route: string, primary = false): MockNode => ({
  ...financeButton(id, '', route), props: { labelKey: key, variant: primary ? 'primary' : 'secondary' },
})

/** Invoice forms retain the domain's nodes, field IDs and commands; only their reading order changes. */
export const invoiceEditorPresentation = (id: string, session: FinanceSession, record: Invoice,
  rows: MockNode[], controls: MockNode[]): MockNode[] | undefined => {
  if (!['invoice_new', 'invoice_lines', 'invoice_design_edit', 'invoice_remainder_edit'].includes(id)) return undefined
  const select = (...ids: string[]) => ids.flatMap(key => controls.find(node => node.id === key) ?? [])
  const summary = rows.find(node => node.id === 'business-invoice-totals')!
  const identity = rows.find(node => node.id === 'business-invoice-identity')!
  const notes: MockNode = { id: 'finance-invoice-notes', component: 'textarea', props: { labelKey: 'notes', rows: 3 } }
  const discard = translatedAction('finance-discard-invoice', 'discardChanges', id)
  const removal = selectInvoiceEditor(session).removedLines
  const feedback: MockNode[] = removal.length ? [{ id: 'invoice-line-feedback', component: 'alert',
    props: { variant: 'success', textKey: 'invoicePresentation.removed',
      textValues: { name: removal.map(line => line.description).join(', ') } } },
  fieldRow('invoice-line-recovery', [
    translatedAction(record.lines[0]?.id === 'handbook' ? 'button_3422' : 'button_3459',
      'invoicePresentation.restoreLine', 'invoice_lines'),
    translatedAction(record.lines[0]?.id === 'handbook' ? 'button_3420' : 'button_3458',
      'invoicePresentation.editRemaining', record.lines[0]?.id === 'handbook' ? 'invoice_remainder_edit' : 'invoice_design_edit'),
    translatedAction(record.lines[0]?.id === 'handbook' ? 'button_3421' : 'button_3472',
      'invoicePresentation.reviewDraft', 'invoice_draft'),
  ])] : []
  if (id === 'invoice_new') {
    const editable = record.lines.some(line => line.id === 'design')
    return [section('invoice-header-fields', 'details', [financeParagraph('invoice-customer', 'Customer: Oak & Co'),
      ...select('button_2319'), fieldRow('invoice-reference-currency', select('input_930', 'select_934')),
      fieldRow('invoice-dates', select('input_931', 'input_932'))]),
    section('invoice-line-fields', 'lines', [
      ...editable ? [section('invoice-first-line', 'line', [...select('input_935'),
        fieldRow('invoice-first-line-amounts', select('input_936', 'input_937')), ...select('select_939')], { number: 1 }, 3)] : [],
      ...rows.filter(node => node.id === 'business-invoice-lines'),
      ...select('button_2075').map(node => ({ ...node, props: { ...node.props,
        labelKey: 'invoicePresentation.editLines', label: undefined } })),
    ]), notes, summary, fieldRow('invoice-editor-actions', [discard, ...select('button_943', 'button_942')])]
  }
  if (id === 'invoice_lines') return [identity, ...feedback,
    ...record.lines.map((line, index) => section(`invoice-line-${line.id}`, 'line', [
      ...select(line.id === 'design' ? 'input_2076' : 'input_2083'),
      fieldRow(`invoice-line-${line.id}-amounts`, select(...line.id === 'design'
        ? ['input_2077', 'input_2078'] : ['input_2084', 'input_2085'])),
      ...select(line.id === 'design' ? 'select_2080' : 'select_2087'),
      ...select(line.id === 'design' ? 'button_2081' : 'button_2088')
        .map(node => ({ ...node, props: { ...node.props, variant: 'danger' },
          interaction: [{ type: 'navigation' as const, targetRoute: 'invoice_lines' }] })),
    ], { number: index + 1 })), notes, summary,
    fieldRow('invoice-editor-actions', [discard, ...select('button_2091').map(node => ({ ...node,
      props: { ...node.props, labelKey: 'invoicePresentation.saveDraft', label: undefined } }))])]
  return [identity, section('invoice-retained-line', 'line', id === 'invoice_design_edit'
    ? [...select('input_3460'), fieldRow('invoice-retained-amounts', select('input_3461', 'input_3462'))]
    : [...select('input_3423'), fieldRow('invoice-retained-amounts', select('input_3424', 'input_3425'))], { number: 1 }),
  notes, summary, fieldRow('invoice-editor-actions', [discard, ...select('button_3464', 'button_3427')])]
}
