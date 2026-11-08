import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { receiptLineTotals, getReceipt, putReceipt, validateReceipt } from '../src/components/features/finance/receipt-model'
import { editReceiptLineField } from '../src/components/features/finance/receipt-lines'
import { beginFileSelection, fileDraft, finishFileSelection, inspectReceiptFile } from '../src/components/features/finance/receipt-files'
import { receiptOriginal, selectReceiptOriginal } from '../src/components/features/finance/receipt-source'
import { receiptNavigationPath, withReceiptRoute } from '../src/components/features/finance/receipt-route'
import { readFinanceTaskOrigin } from '../src/components/features/finance/finance-task-navigation'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const projected = (session: FinanceSession, screen: string) =>
  projectFinanceRecords(screens[screen]!, screen, session, screens)
const run = (session: FinanceSession, screen: string, nodeId: string) => applyFinanceCommand(session, {
  screen, nodeId,
  actions: nodes(projected(session, screen).content).find(node => node.id === nodeId)?.interaction ?? [],
})
const choose = async (session: FinanceSession, files: File[]) => {
  const selection = session.records.receipts.intake.nextSource
  session = beginFileSelection(session, 'upload', files.length)
  return finishFileSelection(session, 'upload', await Promise.all(files.map((file, index) =>
    inspectReceiptFile(file, `file-${selection + index}`))), selection)
}
const pdf = (name = 'replacement.pdf') => new File(['%PDF-1.4\nexact retained replacement\n%%EOF'], name,
  { type: 'application/pdf' })

test('PF01-002: each line net and then its tax round half-up exactly in the owning minor units', () => {
  for (const [currency, price] of [['GBP', '1.00'], ['JPY', '100'], ['KWD', '0.100']]) {
    assert.deepEqual(receiptLineTotals({ id: 'fraction', description: 'Fraction', quantity: '0.145', price: price!,
      tax: 'Zero rated' }, currency!), { net: 15, tax: 0, total: 15 })
  }
  const line = { id: 'tax', description: 'Tax tie', quantity: '1', price: '0.29', tax: '50%' }
  assert.deepEqual(receiptLineTotals(line, 'GBP'), { net: 29, tax: 15, total: 44 })
  assert.deepEqual(receiptLineTotals({ ...line, quantity: '0.5', price: '0.01' }, 'GBP'), { net: 1, tax: 1, total: 2 })
  assert.deepEqual(receiptLineTotals({ ...line, quantity: '0.144999', price: '1.00', tax: 'Zero rated' }, 'GBP'),
    { net: 14, tax: 0, total: 14 })
  assert.deepEqual(receiptLineTotals({ ...line, quantity: '0.145001', price: '1.00', tax: 'Zero rated' }, 'GBP'),
    { net: 15, tax: 0, total: 15 })
  assert.deepEqual(receiptLineTotals({ ...line, price: '1.00', tax: '0.5%' }, 'GBP'), { net: 100, tax: 1, total: 101 })
  for (const quantity of ['0', '-1', '1e2', 'NaN', 'Infinity', '0.0000001']) {
    assert.equal(receiptLineTotals({ ...line, quantity }, 'GBP'), undefined, quantity)
  }
  assert.equal(receiptLineTotals({ ...line, quantity: '9007199254740993', price: '0.01', tax: 'Zero rated' }, 'GBP'), undefined)
  assert.deepEqual(receiptLineTotals({ ...line, price: '90071992547409.91', tax: 'Zero rated' }, 'GBP'),
    { net: Number.MAX_SAFE_INTEGER, tax: 0, total: Number.MAX_SAFE_INTEGER })
  assert.deepEqual(receiptLineTotals({ ...line, tax: 'Unknown' }, 'GBP'), { net: 29 })
})

test('PF01-002: correct document totals become Ready; the former penny-short values are refused', () => {
  const receipt = getReceipt(initial(), 'office')!
  const line = { id: 'fraction', description: 'Fraction', quantity: '0.145', price: '1.00', tax: 'Zero rated' }
  const withLine = { ...receipt, lines: [...receipt.lines, line] }
  const valid = { ...receipt.values, net: '100.15', tax: '20.00', total: '120.15' }
  assert.deepEqual(validateReceipt(withLine, valid, true), {})
  assert.equal(validateReceipt(withLine, { ...valid, net: '100.14', total: '120.14' }, true).total, 'lines')
  const huge = { ...line, price: '90071992547409.91', quantity: '1' }
  assert.equal(validateReceipt({ ...receipt, lines: [huge, { ...huge, id: 'another' }] },
    { ...valid, total: '90071992547409.91' }, true).total, 'lines')
})

test('PF01-002: line editor Cancel, validation, edit and remove keep stable IDs and review status', () => {
  let session = run(initial(), 'receipt_lines', 'receipt-line-edit:office-paper').session
  session = editReceiptLineField(session, 'receipt_line_new', 'input_337', '0.145')!
  session = run(session, 'receipt_line_new', 'button_343').session
  assert.equal(getReceipt(session, 'office')!.lines[0]!.quantity, '2')
  session = run(session, 'receipt_lines', 'receipt-line-edit:office-paper').session
  session = editReceiptLineField(session, 'receipt_line_new', 'input_337', '0')!
  assert.equal(run(session, 'receipt_line_new', 'button_342').destination, 'receipt_line_new')
  session = editReceiptLineField(session, 'receipt_line_new', 'input_337', '0.145')!
  session = editReceiptLineField(session, 'receipt_line_new', 'input_338', '1.00')!
  session = editReceiptLineField(session, 'receipt_line_new', 'select_340', 'Zero rated')!
  session = run(session, 'receipt_line_new', 'button_342').session
  assert.equal(getReceipt(session, 'office')!.lines.length, 1)
  assert.equal(getReceipt(session, 'office')!.lines[0]!.id, 'office-paper')
  assert.equal(getReceipt(session, 'office')!.status, 'Needs review')
  assert.deepEqual(receiptLineTotals(getReceipt(session, 'office')!.lines[0]!, 'GBP'), { net: 15, tax: 0, total: 15 })
  session = run(session, 'receipt_lines', 'receipt-line-edit:office-paper').session
  session = run(session, 'receipt_line_new', 'receipt-line-remove').session
  assert.deepEqual(getReceipt(session, 'office')!.lines, [])
})

test('PF01-004: duplicate comparison and retained alternate use exact sources after replacement and canonical decision', async () => {
  let session = run(initial(), 'receipt_source', 'receipt-original-replace').session
  const file = pdf()
  session = await choose(session, [file])
  session = run(session, 'upload', 'receipt-files-save').session
  const sourceId = getReceipt(session, 'office')!.sourceId!
  const comparison = nodes(projected(session, 'duplicate_compare').content)
  assert.ok(comparison.some(node => node.id === `receipt-original-open:office:${sourceId}`))
  assert.ok(comparison.some(node => node.id === `receipt-original-download:office:${sourceId}`))
  assert.ok(!comparison.some(node => node.id === 'image_468' || node.id === 'compare-image-office'))
  assert.equal(await selectReceiptOriginal(session, { receiptId: 'office', sourceId }, screens).blob!.text(), await file.text())
  session.fields['duplicate_compare:select_2386'] = 'Email copy'
  session = run(session, 'duplicate_compare', 'button_477').session
  session = run(session, 'duplicate_confirm', 'button_481').session
  assert.equal(getReceipt(session, 'office')!.status, 'Duplicate')
  assert.equal(getReceipt(session, 'office-email')!.movementId, 'office')
  assert.ok(nodes(projected(session, 'receipt_duplicate').content).some(node =>
    node.id === `receipt-original-open:office:${sourceId}`))
  session = run(session, 'receipt_duplicate', `receipt-original-open:office:${sourceId}`).session
  assert.equal(receiptOriginal(session, 'receipt_source', screens).blob, file)
  assert.match(receiptNavigationPath('receipt_source', session), new RegExp(`receipt=office&source=${sourceId}`))
  // Primary selection and alternate viewing are independent, even after visiting the kept receipt.
  session = run(session, 'receipt_source', 'receipt-original-open:office:office-original').session
  const path = receiptNavigationPath('receipt_source', session)
  const params = new URL(path, 'https://nessie.invalid').searchParams
  const elsewhere = withReceiptRoute(session, 'office-email')
  const restored = withReceiptRoute(elsewhere, params.get('receipt')!, undefined, undefined, params.get('source')!, 0)
  assert.equal(receiptOriginal(restored, 'receipt_source', screens).source!.id, 'office-original')
  assert.equal(getReceipt(restored, 'office')!.sourceId, sourceId)
  assert.equal(selectReceiptOriginal(restored, { receiptId: 'office', sourceId: 'missing' }, screens).blob, undefined)
  assert.equal(selectReceiptOriginal(restored, { receiptId: 'office-email', sourceId }, screens).blob, undefined)
  const deleted = putReceipt(restored, { ...getReceipt(restored, 'office')!, status: 'Deleted' })
  assert.equal(selectReceiptOriginal(deleted, { receiptId: 'office', sourceId }, screens).blob, undefined)
  let separate = run(restored, 'duplicate_compare', 'button_478').session
  separate.fields['duplicate_separate:input_484'] = 'Separate purchase evidence'
  separate = run(separate, 'duplicate_separate', 'button_486').session
  assert.equal(separate.records.receipts.duplicate.kind, 'separate')
  assert.equal(selectReceiptOriginal(separate, { receiptId: 'office', sourceId }, screens).blob, file)
  assert.equal(nodes(projected(separate, 'receipt_review').content).filter(node =>
    node.id === `receipt-original-open:office:${sourceId}`).length, 1)
})

test('PF01-004: page identity survives source navigation, task origins and missing-page recovery', () => {
  let session = withReceiptRoute(initial(), 'office', undefined, undefined, 'office-original', 0)
  session = run(session, 'receipt_source', 'receipt-original-next').session
  const path = receiptNavigationPath('receipt_source_2', session)
  assert.match(path, /source=office-original&sourcePage=2/)
  assert.equal(receiptOriginal(session, 'receipt_source_2', screens).blob, undefined)
  assert.ok(nodes(projected(session, 'receipt_source_2').content).some(node => node.id === 'receipt-original-previous'))
  session = run(session, 'receipt_source_2', 'receipt-original-previous').session
  assert.ok(receiptOriginal(session, 'receipt_source', screens).blob)
  const origin = { screenId: 'receipt_source', receiptId: 'office', sourceId: 'office-original', sourcePage: 1,
    epoch: session.epoch, generation: 'test-team' }
  assert.deepEqual(readFinanceTaskOrigin({ financeTaskOrigin: origin }, session.epoch, 'test-team'), origin)
  assert.equal(readFinanceTaskOrigin({ financeTaskOrigin: { ...origin, sourcePage: -1 } }, session.epoch, 'test-team'), undefined)
})

test('Group05: explicit invalid-upload Cancel retires its real File owner; Choose again and Back retain it', async () => {
  let session = await choose(initial(), [pdf(), new File(['MZ'], 'bad.exe')])
  const token = fileDraft(session, 'upload')!.selection
  session = run(session, 'upload', 'receipt-files-save').session
  const again = run(session, 'upload_invalid', 'receipt-files-correct')
  assert.equal(again.destination, 'upload')
  assert.equal(fileDraft(again.session, 'upload')!.choices.length, 2)
  const back = applyFinanceCommand(session, { screen: 'upload_invalid', actions: [{ type: 'navigation', targetRoute: 'upload' }] })
  assert.equal(fileDraft(back.session, 'upload')!.selection, token)
  session = run(session, 'upload_invalid', 'receipt-files-cancel').session
  assert.equal(fileDraft(session, 'upload'), undefined)
  assert.equal(finishFileSelection(session, 'upload', [], token), session)
  assert.equal(session.records.receipts.intake.batches.length, 0)
})
