import assert from 'node:assert/strict'
import test from 'node:test'
import desktop from '../src/components/features/finance/data/desktop.json'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import { sourceEvidenceLayout, sourceEvidenceTasks } from '../src/components/features/finance/source-evidence-presentation'
import { financeTaskHome, financeRoutePresentations } from '../src/components/features/finance/finance-task-routes'
import { receiptViewState } from '../src/components/features/finance/receipt-record'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const screens = financeInventory(desktop as unknown as Record<string, MockScreen>)
const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const project = (id: string, session = initial()) => projectFinanceRecords(screens[id]!, id,
  { ...session, state: receiptViewState(session, id) }, screens)

test('L07-003: compact evidence tasks have real page homes and commands remain distinct from dismissal', () => {
  assert.equal(Object.keys(sourceEvidenceTasks).length, 15)
  for (const id of Object.keys(sourceEvidenceTasks)) {
    assert.equal(financeRoutePresentations[id]?.kind, 'dialog', id)
    assert.equal(financeRoutePresentations[financeTaskHome(id)]?.kind, 'page', id)
  }
  assert.equal(nodes(project('transaction_evidence_attach').content)
    .find(node => node.id === 'receipt-files-cancel')?.taskDismiss, true)
  assert.equal(sourceEvidenceTasks.transaction_evidence_pick!.dismissId, 'button_3401')
  assert.equal(sourceEvidenceTasks.transaction_evidence_unlinked!.dismissId, undefined)
})

test('L07-007: source footer owns navigation and position, retaining exact node actions and document bytes', () => {
  for (const id of ['receipt_source', 'receipt_source_2', 'linked_receipt_source', 'linked_receipt_source_2',
    'evidence_view_edit', 'evidence_view_edit_2', 'credit_note_source']) {
    const presented = financePresentation(project(id)).content.slice(2)
    const layout = sourceEvidenceLayout(id, presented)
    assert.ok(layout.footer.length, id)
    assert.deepEqual(nodes([...layout.body, ...layout.footer]).filter(node => node.component === 'button')
      .map(node => [node.id, node.interaction]).sort(), nodes(presented).filter(node => node.component === 'button')
      .map(node => [node.id, node.interaction]).sort(), id)
    assert.deepEqual(nodes(layout.body).filter(node => node.component === 'image'),
      nodes(presented).filter(node => node.component === 'image'), id)
    assert.equal(nodes(layout.body).some(node => node.id === 'receipt-original-position'), false, id)
  }
  const other = [{ id: 'untouched', component: 'button' }]
  assert.deepEqual(sourceEvidenceLayout('receipt_review', other), { body: other, footer: [] })
})

test('L07-002/003/008: cold download tasks are compact byte decisions, never successful-save claims', () => {
  const available = nodes(project('receipt_source_download').content)
  assert.equal(available.some(node => node.component === 'image'), false)
  assert.equal(available.some(node => node.id === 'receipt-original-next'), false)
  assert.ok(available.some(node => node.id === 'receipt-original-download'))
  assert.equal(available.find(node => node.id === 'receipt-original-return')?.interaction?.[0]?.targetRoute, 'receipt_source')
  for (const id of ['receipt_source_2_download', 'credit_note_download']) {
    const missing = nodes(project(id).content)
    assert.ok(missing.some(node => node.props?.textKey === 'intakeFiles.originalMissing'), id)
    assert.equal(missing.some(node => node.id === 'receipt-original-download'), false, id)
    assert.equal(missing.some(node => node.component === 'image'), false, id)
  }
})

test('L07-005/006: evidence emptiness and unlink recovery retain useful context with compact actions', () => {
  const empty = nodes(project('new_transaction_evidence').content)
  assert.ok(empty.some(node => node.props?.textKey === 'sourceEvidence.noDraftEvidence'))
  const recovery = nodes(project('new_transaction_evidence_unlinked').content)
  assert.ok(recovery.some(node => node.props?.textKey === 'sourceEvidence.draftUnlinked'))
  assert.ok(recovery.some(node => node.id === 'button_3406'))
  assert.ok(recovery.some(node => node.id === 'button_3407'))
})
