import { selectInvoiceEditor } from '../src/components/features/finance/business-model'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { setInvoiceField, invoiceFieldErrors } from '../src/components/features/finance/invoice-editor'
import { invoiceTotals } from '../src/components/features/finance/business-model'
import { financeTaskRoutes } from '../src/components/features/finance/finance-task-routes'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const read = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const raw = read('../src/components/features/finance/data/desktop.json') as Record<string, MockScreen>
const screens = financeInventory(raw)
const initial = (): FinanceSession => ({ state: read('../src/components/features/finance/data/manifest.json').defaults,
  fields: {}, savedFields: {}, records: initialFinanceRecords(), epoch: 1, menuScreen: 'overview' })
const flatten = (nodes: MockNode[]): MockNode[] =>
  nodes.flatMap(node => node.pane ? [] : [node, ...flatten(node.children ?? [])])
const view = (id: string, session: FinanceSession) =>
  financePresentation(projectFinanceRecords(screens[id]!, id, session, screens))
const command = (session: FinanceSession, screen: string, id: string) => {
  const node = flatten(view(screen, session).content).find(node => node.id === id)!
  assert.ok(node, id)
  return applyFinanceCommand(session, { screen, nodeId: id, actions: node.interaction ?? [] })
}

test('invoice editors place editable fields and notes before one total and closing actions', () => {
  for (const id of ['invoice_new', 'invoice_lines', 'invoice_design_edit', 'invoice_remainder_edit']) {
    const nodes = flatten(view(id, initial()).content)
    const index = (key: string) => nodes.findIndex(node => node.id === key)
    assert.ok(index('finance-invoice-notes') < index('business-invoice-totals'), id)
    assert.ok(index('business-invoice-totals') < index('invoice-editor-actions'), id)
    assert.equal(nodes.filter(node => node.id === 'business-invoice-totals').length, 1, id)
    assert.equal(new Set(nodes.map(node => node.id)).size, nodes.length, id)
  }
  const nodes = flatten(view('invoice_new', initial()).content)
  assert.ok(nodes.findIndex(node => node.id === 'input_930') < nodes.findIndex(node => node.id === 'business-invoice-lines'))
  assert.equal(nodes.find(node => node.id === 'button_2075')!.props!.labelKey, 'invoicePresentation.editLines')
})

test('inline removal, retained editing and restore preserve committed identity, notes and snapshots', () => {
  let session = setInvoiceField(initial(), 'invoice_new', 'finance-invoice-notes', 'Customer note: prototype is our product')!
  const saved = structuredClone(session.records.business.invoices.inv015)
  const cash = structuredClone(session.records.movements)
  let result = command(session, 'invoice_lines', 'button_2081')
  assert.equal(result.destination, 'invoice_lines')
  session = result.session
  assert.deepEqual(selectInvoiceEditor(session).draft.lines.map(line => line.id), ['handbook'])
  assert.deepEqual(session.records.business.invoices.inv015, saved)
  assert.deepEqual(session.records.movements, cash)
  assert.ok(flatten(view('invoice_lines', session).content).some(node => node.id === 'invoice-line-feedback'))
  result = command(session, 'invoice_lines', 'button_3422')
  session = result.session
  assert.equal(selectInvoiceEditor(session).draft.lines.length, 2)
  assert.equal(selectInvoiceEditor(session).draft.notes, 'Customer note: prototype is our product')
  session = command(session, 'invoice_lines', 'button_2088').session
  result = command(session, 'invoice_lines', 'button_3472')
  assert.equal(result.destination, 'invoice_design_draft')
  assert.equal(invoiceTotals(result.session.records.business.invoices.inv015).total, 54000)
  assert.deepEqual(result.session.records.movements, cash)
})

test('line validation remains associated with the exact retained control after composition', () => {
  let session = setInvoiceField(initial(), 'invoice_lines', 'input_2084', '')!
  session = command(session, 'invoice_lines', 'button_2091').session
  assert.equal(invoiceFieldErrors('invoice_lines', session).input_2084, 'invoiceLine')
  const nodes = flatten(view('invoice_lines', session).content)
  assert.ok(nodes.some(node => node.id === 'input_2084'))
  session = setInvoiceField(session, 'invoice_lines', 'input_2084', '2')!
  const result = command(session, 'invoice_lines', 'button_2091')
  assert.equal(result.destination, 'invoice_draft')
  assert.equal(invoiceTotals(result.session.records.business.invoices.inv015).total, 66000)
})

test('retained issue, send and payment decisions use the existing shared dialog classification', () => {
  for (const variant of ['design', 'remainder']) {
    for (const step of ['issue', 'send', 'payment', 'payment_review']) {
      const id = `invoice_${variant}_${step}`
      assert.equal(financeTaskRoutes[id]?.kind, 'dialog', id)
      assert.ok(screens[financeTaskRoutes[id]!.home], id)
    }
  }
})

test('all 45 assigned source compositions remain immutable and accounted for', () => {
  const assignment = read('../../docs/testing/finance-mock/completeness-20261107/layout/assignments.json')
  const ids: string[] = assignment.groups.filter((group: { id: string }) => ['13', '14'].includes(group.id))
    .flatMap((group: { ids: string[] }) => group.ids)
  assert.equal(ids.length, 45)
  const before = JSON.stringify(screens)
  for (const id of ids) {
    const projected = view(id, initial())
    assert.ok(projected.content.length, id)
    assert.ok(projected.content[0]?.children?.some(node => node.component === 'heading'), id)
  }
  assert.equal(JSON.stringify(screens), before)
})
