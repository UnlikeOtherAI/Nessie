import { invoiceCreditMinor } from '../src/components/features/finance/credit-documents'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { projectBusinessRecord, invoiceTotals } from '../src/components/features/finance/business-record'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { beginMessageReview } from '../src/components/features/finance/agent-message'
import { invoiceForScreen } from '../src/components/features/finance/business-projection'
import { financeTaskContent } from '../src/components/features/finance/finance-task-content'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { financeTaskRoutes } from '../src/components/features/finance/finance-task-routes'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const screens = financeInventory(read('../src/components/features/finance/data/desktop.json'))
const initial = (): FinanceSession => ({ state: read('../src/components/features/finance/data/manifest.json').defaults,
  records: initialFinanceRecords(), fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const project = (id: string, session = initial()): MockScreen => projectBusinessRecord(screens[id]!, id, session)
const node = (id: string, screen: MockScreen) => flatten(screen.content).find(node => node.id === id)!
const execute = (session: FinanceSession, screen: string, nodeId: string) => applyFinanceCommand(session, {
  screen, nodeId, actions: node(nodeId, project(screen, session))?.interaction ?? [],
})

test('compact invoice decisions retain their specific explanation and original financial controls', () => {
  for (const [id, explanation, actions] of [
    ['invoice_issue', 'alert_968', ['button_969']],
    ['invoice_cancel', 'alert_2440', ['button_1020']],
    ['invoice_credit', 'paragraph_1025', ['button_1026', 'button_1027']],
    ['invoice_015_cancel', 'paragraph_1862', ['button_1864']],
  ] as const) {
    const screen = project(id)
    assert.ok(node(explanation, screen), id)
    for (const action of actions) assert.ok(node(action, screen)?.interaction?.length, `${id}/${action}`)
  }
  assert.equal(node('button_1864', project('invoice_015_cancel')).props?.variant, 'danger')
  const view = financePresentation(project('invoice_credit')).content
  const compact = financeTaskContent(view.slice(2), initial().state, 'button_7027')
  assert.ok(compact.actions.some(node => node.id === 'button_1027'))
  const session = initial()
  session.records.business.invoices.inv014.notes = 'Keep GB SAMPLE 001 exactly.'
  assert.equal(node('business-invoice-notes', project('invoice_credit', session)).props?.text,
    'Keep GB SAMPLE 001 exactly.')
})

test('credit rejection is attached to the amount or reason without consuming the decision', () => {
  for (const [field, value, key] of [['input_1023', '1200.001', 'creditAmountRequired'],
    ['input_1024', '', 'reasonRequired']]) {
    const session = initial()
    session.fields[`invoice_credit:${field}`] = value!
    const result = execute(session, 'invoice_credit', 'button_1026')
    assert.equal(result.destination, 'invoice_credit')
    assert.equal(invoiceCreditMinor(result.session, 'inv014'), 0)
    assert.equal(node(field!, project('invoice_credit', result.session)).props?.errorKey, `invoicePresentation.${key}`)
  }
})

test('Edit credit remains a workflow action rather than the dialog dismissal', () => {
  const task = financeTaskRoutes.invoice_credit_review!
  assert.equal(task.dismissId, undefined)
  let session = initial()
  session.fields['invoice_credit:input_1023'] = '100.00'
  session.fields['invoice_credit:input_1024'] = 'Reduced scope'
  session = execute(session, 'invoice_credit', 'button_1026').session
  const view = financePresentation(project('invoice_credit_review', session)).content
  const back = view[0]!.children!.find(node => node.props?.label === 'Back')!
  const compact = financeTaskContent(view.slice(2), session.state, back.id)
  assert.ok(compact.actions.some(node => node.id === 'button_1775'))
  const edit = execute(session, 'invoice_credit_review', 'button_1775')
  assert.equal(edit.destination, 'invoice_credit')
  assert.equal(invoiceCreditMinor(edit.session, 'inv014'), 0)
  assert.equal(edit.session.records.business.creditDraft?.amount, 10000)
})

test('settings keep multiline values and precise existing validation at their controls', () => {
  const session = initial()
  session.fields['invoice_settings:input_2473'] = ''
  session.fields['invoice_settings:input_2478'] = ''
  session.fields['invoice_settings:input_2479'] = '0'
  const result = execute(session, 'invoice_settings', 'button_2482')
  const view = project('invoice_settings', result.session)
  for (const id of ['input_2474', 'input_2476']) assert.equal(node(id, view).component, 'textarea')
  for (const id of ['input_2473', 'input_2478', 'input_2479']) assert.ok(node(id, view).props?.errorKey)
  assert.equal(result.session.records.business.settings.input_2479, '016')
})

test('delivery recovery leads with the reason and preserves every authored recovery action', () => {
  for (const [id, notice, actions] of [
    ['invoice_delivery_failed', 'alert_3167', ['button_3176', 'button_3168', 'button_3169']],
    ['reminder_failed', 'alert_3170', ['button_3179', 'button_3171', 'button_3172']],
    ['invoice_delivery_uncertain', 'alert_3158', ['button_3159', 'button_3160']],
    ['reminder_uncertain', 'alert_3161', ['button_3162', 'button_3163']],
  ] as const) {
    const view = project(id)
    const nodes = flatten(view.content)
    for (const action of actions) {
      assert.ok(nodes.findIndex(node => node.id === notice) < nodes.findIndex(node => node.id === action), id)
      assert.deepEqual(node(action, view).interaction, node(action, screens[id]!).interaction)
    }
    assert.equal(node(actions[0], view).props?.variant, 'primary')
  }
})

test('recovery reads immutable approved message values after unrelated fields change', () => {
  let session = execute(initial(), 'invoice_issue', 'button_969').session
  session = beginMessageReview(session, 'inv015')
  session.fields['agent_send:input_1715'] = 'Keep GB SAMPLE 001\nCustomer prose stays exact.'
  session = applyFinanceCommand(session, { screen: 'agent_send', nodeId: 'button_1717', actions: [] }).session
  const approved = session.records.business.deliveries['inv015-send']!
  session.fields['agent_send:input_1715'] = 'Unapproved replacement'
  const view = project('invoice_delivery_uncertain', session)
  assert.match(JSON.stringify(node('invoice-retained-request', view)), /Keep GB SAMPLE 001/)
  assert.doesNotMatch(JSON.stringify(node('invoice-retained-request', view)), /Unapproved replacement/)
  assert.equal(session.records.business.deliveries['inv015-send'], approved)
})

test('draft and issued PDF requests use the committed INV-015 identity and basis', () => {
  for (const id of ['invoice_pdf_request', 'invoice_pdf_ready', 'invoice_issued_pdf_request', 'invoice_issued_pdf_ready']) {
    assert.equal(invoiceForScreen(id), 'inv015', id)
    const session = initial()
    session.records.business.invoices.inv015.reference = 'CUSTOM-027'
    session.records.business.invoices.inv015.notes = 'Customer says GB SAMPLE 001'
    const before = structuredClone(session.records)
    const view = project(id, session)
    assert.match(JSON.stringify(view), /CUSTOM-027/)
    assert.match(JSON.stringify(view), /Customer says GB SAMPLE 001/)
    assert.ok(node('invoice-pdf-payment', view))
    assert.equal(invoiceTotals(session.records.business.invoices.inv015).total, 60000)
    assert.deepEqual(session.records, before)
  }
})
