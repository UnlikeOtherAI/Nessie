import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { financeTaskContent, findFinanceTaskControl, findFinanceTaskDismiss } from '../src/components/features/finance/finance-task-content'
import { financeTaskRoutes } from '../src/components/features/finance/finance-task-routes'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { editReceiptField } from '../src/components/features/finance/receipt-editor'
import { beginFileSelection, finishFileSelection } from '../src/components/features/finance/receipt-files'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const read = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const desktop = financeInventory(read('../src/components/features/finance/data/desktop.json'))
const session = (): FinanceSession => ({ state: read('../src/components/features/finance/data/manifest.json').defaults,
  fields: {}, savedFields: {}, records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const project = (id: string, current = session()): MockScreen =>
  projectFinanceRecords(desktop[id]!, id, current, desktop)
const control = (id: string, nodeId: string, current = session()) =>
  findFinanceTaskControl(project(id, current).content, nodeId)!

test('capture actions remain on their stable page row and retain the authored transition commands', () => {
  const current = session(), before = JSON.stringify(current)
  const projected = project('scan_pages', current)
  const table = control('scan_pages', 'scan-captured-pages', current)
  const rows = table.props!.rows as { id: string; actions: MockNode[] }[]
  assert.deepEqual(rows.map(row => row.id), ['front', 'items'])
  assert.deepEqual(rows[0]!.actions, [])
  assert.deepEqual(rows[1]!.actions.map(node => node.id), ['button_3022', 'button_3023', 'button_3024'])
  for (const node of rows[1]!.actions) {
    const authored = findFinanceTaskControl(desktop.scan_pages!.content, node.id)!
    assert.deepEqual(node.interaction, authored.interaction)
    assert.equal(flatten(projected.content).filter(item => item.id === node.id).length, 0)
  }
  for (const [id, expected] of [['scan_one_page', ['front']], ['scan_reordered', ['items', 'front']]] as const) {
    assert.deepEqual((control(id, 'scan-captured-pages').props!.rows as { id: string }[]).map(row => row.id), expected)
  }
  assert.equal(JSON.stringify(current), before, 'presentation does not commit capture or mutate financial records')
})

test('recovery dialog dismissal only abandons picked drafts and leaves receipt/source/cash records intact', () => {
  for (const [id, receiptId] of [['damaged_replace', 'damaged'], ['locked_replace', 'locked']]) {
    let current = session()
    current.records.receipts.sourceTask = { receiptId: receiptId!, mode: 'replace', returnRoute: 'receipts' }
    const records = structuredClone(current.records)
    current = finishFileSelection(beginFileSelection(current, id!), id!, [{ source: {
      id: 'picked-test', filename: 'replacement.png', origin: 'picked', available: true, pages: ['file'],
      blob: new Blob(['retained local bytes']),
    } }])
    const content = financePresentation(project(id!, current)).content
    const dismiss = findFinanceTaskDismiss(content, current.state)!
    assert.equal(dismiss.id, 'receipt-files-cancel')
    const compact = financeTaskContent(content.slice(2), current.state, dismiss.id)
    assert.deepEqual(compact.actions.map(node => node.id), ['receipt-files-save'])
    const result = applyFinanceCommand(current, { screen: id!, nodeId: dismiss.id, actions: dismiss.interaction ?? [] })
    assert.equal(result.destination, 'receipts')
    assert.deepEqual(result.session.records.receipts.byId, records.receipts.byId)
    assert.deepEqual(result.session.records.movements, records.movements)
    assert.deepEqual(result.session.records.receipts.intake.fileDrafts, {})
    assert.equal(result.session.records.receipts.sourceTask, undefined)
  }
  assert.equal(financeTaskRoutes.locked_transaction!.dismissId, 'button_899')
  assert.equal(financeTaskRoutes.scan_denied!.dismissId, 'button_3036')
  assert.equal(financeTaskRoutes.scan_retake!.dismissId, undefined, 'Capture replacement remains a workflow action')
})

test('recovery grids retain edited prose and field errors; readable facts use committed values', () => {
  let current = session()
  const prose = 'Sample date'
  current = editReceiptField(current, 'damaged_manual', 'input_2977', prose)!
  const nodes = flatten(project('damaged_manual', current).content)
  assert.equal(nodes.find(node => node.id === 'input_2977')!.props!.value, prose)
  assert.equal(nodes.find(node => node.id === 'damaged_manual-fields')!.children!.length, 7)
  assert.equal(nodes.filter(node => node.id === 'input_2977').length, 1)
  current.records.receipts.byId.damaged!.values.supplier = prose
  current.records.receipts.byId.damaged!.values.total = '99.00'
  const facts = control('damaged_ready', 'paragraph_2994-facts', current).props!.rows as { c1: string }[]
  assert.equal(facts[0]!.c1, prose, 'saved customer prose never re-enters authored copy cleanup')
  assert.equal(facts[5]!.c1, '£99.00 GBP')
  current.records.receipts.intake.fileErrors.damaged_replace = 'chooseFile'
  assert.equal(control('damaged_replace', 'upload_2997', current).props!.errorKey, 'intakeFiles.chooseFile')
  assert.equal(findFinanceTaskControl(project('damaged_replace', current).content, 'receipt-file-error'), undefined)
})

test('recovery composition retains all editor and non-dismissal controls in the shared tree', () => {
  for (const id of ['damaged_manual', 'locked_manual', 'locked_review']) {
    const expected = flatten(desktop[id]!.content).filter(node => ['input', 'select'].includes(node.component))
    const actual = flatten(project(id).content)
    for (const node of expected) assert.equal(actual.filter(item => item.id === node.id).length, 1, `${id}/${node.id}`)
  }
  const children = control('locked_review', 'stack_11063').children!
  assert.equal(children[0]!.id, 'badge_3007')
  assert.ok(children.some(node => node.id === 'button_3061'))
  for (const id of ['locked_transaction', 'scan_denied', 'scan_retake']) {
    const task = financeTaskRoutes[id]!, content = financePresentation(project(id)).content
    const dismiss = findFinanceTaskControl(content, task.dismissId)
      ?? content[0]!.children!.find(node => node.props?.label === 'Back')!
    const compact = financeTaskContent(content.slice(2), session().state, dismiss.id)
    const actions = flatten(financePresentation(desktop[id]!).content.slice(2)).filter(node => node.component === 'button'
      && node.id !== dismiss.id && !['Back', 'Chat', 'Help / chat'].includes(String(node.props?.label)))
    assert.deepEqual(compact.actions.map(node => node.id).sort(), actions.map(node => node.id).sort())
  }
})

test('picked locked originals reopen with their retained filename and manual-review doorway', () => {
  const current = session(), receipt = current.records.receipts.byId.locked!
  receipt.status = 'Processing'
  receipt.sources.push({ id: 'picked-locked', filename: 'Actual replacement.png', available: true,
    origin: 'picked', pages: ['file'], blob: new Blob(['local original']) })
  receipt.sourceId = 'picked-locked'
  const before = JSON.stringify(current.records)
  const text = control('locked_processing', 'paragraph_3005', current)
  assert.deepEqual(text.props!.textValues, { filename: 'Actual replacement.png', original: 'Locked_invoice.pdf' })
  const action = control('locked_processing', 'button_3006', current)
  assert.equal(action.props!.labelKey, 'intakeFiles.enterManually')
  assert.deepEqual(action.interaction, [{ type: 'navigation', targetRoute: 'locked_manual' }])
  assert.equal(JSON.stringify(current.records), before)
})


test('rejected damaged and locked replacements retain their originating page through Cancel', () => {
  for (const [home, task, receiptId] of [['receipt_failed', 'damaged_replace', 'damaged'],
    ['locked_manual', 'locked_replace', 'locked']]) {
    let current = session()
    current.records.receipts.selectedId = receiptId
    const doorway = flatten(project(home, current).content).find(node => node.component === 'button'
      && node.interaction?.some(action => action.targetRoute === task))!
    current = applyFinanceCommand(current, { screen: home, nodeId: doorway.id,
      actions: doorway.interaction! }).session
    assert.equal(current.records.receipts.sourceTask!.returnRoute, home)
    const save = control(task, 'receipt-files-save', current)
    for (let attempt = 0; attempt < 2; attempt++) {
      const refused = applyFinanceCommand(current, { screen: task, nodeId: save.id, actions: save.interaction! })
      assert.equal(refused.destination, task)
      current = refused.session
      assert.equal(current.records.receipts.sourceTask!.returnRoute, home)
    }
    const cancel = findFinanceTaskDismiss(project(task, current).content, current.state)!
    const closed = applyFinanceCommand(current, { screen: task, nodeId: cancel.id, actions: cancel.interaction! })
    assert.equal(closed.destination, home)
    assert.equal(closed.session.records.receipts.sourceTask, undefined)
    assert.equal(closed.session.records.receipts.byId[receiptId]!.status, 'Failed')
  }
})
