import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { lineTotals, validateInvoice, selectInvoiceEditor } from '../src/components/features/finance/business-model'
import { setInvoiceField } from '../src/components/features/finance/invoice-editor'
import { receiptLineTotals } from '../src/components/features/finance/receipt-model'
import { lineTaxMinor, invoiceTaxChoices } from '../src/components/features/finance/tax-treatment'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'invoices' })

test('explicit UK/Czech rates use the same exact tax arithmetic for invoice and receipt lines', () => {
  for (const [choice, expected] of [['5% VAT', 500], ['12% VAT', 1200], ['21% VAT', 2100],
    ['20% VAT', 2000], ['Zero rated', 0], ['Exempt', 0], ['Outside scope', 0], ['Reverse charge', 0]] as const) {
    const line = { id: 'one', description: 'Reviewed supply', quantity: '1', price: '100.00', tax: choice }
    assert.deepEqual(lineTotals(line), { net: 10000, tax: expected, total: 10000 + expected })
    assert.deepEqual(receiptLineTotals(line, 'GBP'), lineTotals(line))
    assert.equal(line.tax, choice)
  }
  const penny = { id: 'penny', description: 'Fractional supply', quantity: '0.5', price: '0.05', tax: '21% VAT' }
  assert.deepEqual(lineTotals(penny), { net: 3, tax: 1, total: 4 })
  assert.deepEqual(receiptLineTotals(penny, 'CZK'), lineTotals(penny))
  for (const invalid of ['NaN', 'Infinity', '-1%', '101%', 'arbitrary treatment']) {
    assert.equal(lineTaxMinor(10000, invalid), undefined)
  }
})

test('changing document currency never chooses a rate and unsafe aggregate invoice totals are refused', () => {
  let session = setInvoiceField(initial(), 'invoice_new', 'select_939', '5% VAT')!
  session = setInvoiceField(session, 'invoice_new', 'select_934', 'CZK')!
  assert.equal(selectInvoiceEditor(session).draft.lines[0]!.tax, '5% VAT')
  assert.equal(validateInvoice(selectInvoiceEditor(session).draft), undefined)
  const record = structuredClone(selectInvoiceEditor(session).draft)
  record.lines = ['first', 'second'].map(id => ({ id, description: id, quantity: '1',
    price: '45035996273704.96', tax: 'Exempt' }))
  assert.equal(validateInvoice(record), 'invoiceLine')
})

test('ordinary invoice, receipt and supplier fields advertise all deliberate treatments without mutating records', () => {
  const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
    'utf8')) as Record<string, MockScreen>
  const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
  const session = initial(), before = structuredClone(session)
  for (const [screen, id] of [['invoice_new', 'select_939'], ['invoice_lines', 'select_2087'],
    ['supplier_defaults', 'select_1124'], ['receipt_review', 'supplier-tax-treatment']]) {
    const projected = projectFinanceRecords(screens[screen!]!, screen!, session)
    const node = flatten(projected.content).find(node => node.id === id)!
    assert.ok(node)
    const options = node.props?.options as string[]
    for (const choice of invoiceTaxChoices) assert.ok(options.includes(choice), `${screen}/${choice}`)
  }
  assert.deepEqual(session, before)
})
