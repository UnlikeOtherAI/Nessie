import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { financeTaskRoutes } from '../src/components/features/finance/finance-task-routes'
import { findFinanceTaskControl, findFinanceTaskDismiss,
  financeTaskContent } from '../src/components/features/finance/finance-task-content'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { editIntakeField } from '../src/components/features/finance/intake-rules'
import { beginFileSelection, finishFileSelection,
  inspectReceiptFile } from '../src/components/features/finance/receipt-files'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const read = (name: string) => JSON.parse(readFileSync(new URL(`../src/components/features/finance/data/${name}.json`,
  import.meta.url), 'utf8'))
const screens = financeInventory(read('desktop'))
const initial = (): FinanceSession => ({ state: { ...read('manifest').defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' })
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const project = (id: string, session: FinanceSession) => financePresentation(projectFinanceRecords(
  screens[id] as MockScreen, id, session, screens))
const command = (id: string, nodeId: string, session: FinanceSession) => {
  const node = flatten(project(id, session).content).find(node => node.id === nodeId)!
  assert.ok(node, `${id}/${nodeId}`)
  return applyFinanceCommand(session, { screen: id, nodeId, actions: node.interaction ?? [] })
}
const dismiss = (id: string, session: FinanceSession) => {
  const task = financeTaskRoutes[id]!, content = project(id, session).content
  const node = findFinanceTaskDismiss(content, session.state) ?? findFinanceTaskControl(content, task.dismissId)
    ?? content[0]?.children?.find(item => item.props?.label === 'Back')
  assert.ok(node, id)
  return { node, compact: financeTaskContent(content.slice(2), session.state, node.id) }
}

test('intake task dismissal cannot save a rule or consume its older-mail workflow', () => {
  let session = command('intake', 'button_1543', initial()).session
  session = editIntakeField(session, 'intake_rule', 'input_1551', 'orders@local.example')!
  session = editIntakeField(session, 'intake_rule', 'input_1552', 'Invoice')!
  const task = dismiss('intake_rule', session)
  assert.ok(task.compact.actions.some(node => node.id === 'button_1555'))
  assert.ok(task.compact.nodes.some(node => flatten([node]).some(child => child.id === 'input_1551')))
  const closed = command('intake_rule', task.node.id, session)
  assert.equal(closed.session.records.receipts.intake.rules.length, 1)
  assert.equal(closed.session.records.receipts.intake.ruleDraft, undefined)
  const saved = command('intake_rule', 'button_1555', session)
  assert.equal(saved.destination, 'intake_rule_saved')
  assert.equal(saved.session.records.receipts.intake.rules.length, 2)
  const result = dismiss('intake_rule_saved', saved.session)
  assert.equal(result.node.id, 'button_1559')
  assert.ok(result.compact.actions.some(node => node.id === 'button_1560'))
  assert.equal(command('intake_rule_saved', result.node.id, saved.session).session.state.finance_task,
    saved.session.state.finance_task)
  assert.equal(command('intake_rule_saved', 'button_1560', saved.session).destination, 'agent_request')
})

test('file validation task closes back to its unchanged File selection without creating a receipt', async () => {
  const file = new File(['%PDF-1.4\n%%EOF'], 'Local original.pdf', { type: 'application/pdf' })
  let session = beginFileSelection(initial(), 'upload')
  session = finishFileSelection(session, 'upload', [await inspectReceiptFile(file, 'retained-file')])
  const task = dismiss('upload_invalid', session)
  const closed = command('upload_invalid', task.node.id, session)
  assert.equal(closed.destination, 'upload')
  assert.equal(closed.session.records.receipts.intake.batches.length, 0)
  assert.equal(closed.session.records.receipts.intake.fileDrafts['upload:batch']!.choices[0]!.source.blob, file)
  assert.ok(task.compact.actions.some(node => node.id === 'receipt-files-keep-subset'))
  assert.ok(!task.compact.actions.some(node => node.id === task.node.id))
})
