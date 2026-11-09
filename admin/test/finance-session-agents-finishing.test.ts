import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { projectAgentRecord } from '../src/components/features/finance/agent-presentation'
import { captureFinanceExport, selectedFinanceExport } from '../src/components/features/finance/agent-export-model'
import { defaultExportDraft, withAgent } from '../src/components/features/finance/agent-model'
import { financeInventory } from '../src/components/features/finance/finance-inventory'
import { financePresentation } from '../src/components/features/finance/mock-presentation'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'
import { financeRoutePresentations, financeTaskRoutes } from '../src/components/features/finance/finance-task-routes'
import { financeTaskContent, findFinanceTaskControl, findFinanceTaskDismiss } from '../src/components/features/finance/finance-task-content'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'

const desktop = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const mobile = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/mobile.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, epoch: 0,
  menuScreen: 'overview', records: initialFinanceRecords() })
const flatten = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])

test('six compact agent tasks reuse Dialog and closing never executes a financial approval', () => {
  for (const id of ['agent_chart', 'agent_credit', 'agent_export', 'agent_picker', 'agent_tags', 'agent_xero']) {
    const session = initial()
    session.records.agents.access.CFO.tools = true
    const task = financeTaskRoutes[id]!
    assert.equal(financeRoutePresentations[id]?.kind, 'dialog', id)
    const source = financeInventory(desktop)[id]!
    const content = financePresentation(projectAgentRecord(source, id, session)).content
    const header = content[0]!.children!
    const dismiss = findFinanceTaskDismiss(content, session.state)
      ?? findFinanceTaskControl(content, task.dismissId) ?? header.find(node => node.props?.label === 'Back')!
    assert.ok(dismiss, id)
    const compact = financeTaskContent(content.slice(2), session.state, dismiss.id)
    assert.equal(compact.actions.some(node => node.id === dismiss.id), false, id)
    assert.notEqual(dismiss.props?.variant, 'primary', id)
    const result = applyFinanceCommand(session, { screen: id, nodeId: dismiss.id, actions: dismiss.interaction ?? [] })
    assert.deepEqual(result.session.records.movements, session.records.movements, id)
    assert.deepEqual(result.session.records.business.invoices, session.records.business.invoices, id)
    assert.deepEqual(result.session.records.receipts.byId, session.records.receipts.byId, id)
    assert.deepEqual(result.session.records.agents.exports, session.records.agents.exports, id)
  }
})

test('actor picker identities follow stable authored choices without altering grants, requests or callbacks', () => {
  for (const phone of [false, true]) {
    const screens = financeInventory(desktop, phone ? mobile : undefined)
    const source = screens[phone ? 'm_agent_picker' : 'agent_picker']!
    const session = withAgent(initial(), { actor: 'Personal assistant', picker: { screen: 'agent_personal', actor: 'Personal assistant' } })
    const before = structuredClone(session)
    const nodes = flatten(financePresentation(projectAgentRecord(source, 'agent_picker', session)).content)
    for (const [id, label, initials] of [['section_2497', 'CFO', 'CFO'], ['section_2503', 'Personal assistant', 'PA']]) {
      const row = nodes.find(node => node.id === id)!
      assert.equal(row.presentation?.kind, 'record')
      if (row.presentation?.kind === 'record') assert.deepEqual(row.presentation.identity, { label, initials })
      assert.deepEqual(row.interaction, flatten(source.content).find(node => node.id === id)!.interaction)
      assert.deepEqual(row.children, flatten(source.content).find(node => node.id === id)!.children)
    }
    assert.deepEqual(session, before)
  }
})

test('export previews align only actual monetary columns, keeping captured rows and bytes intact', async () => {
  for (const scope of ['Ready receipts matching this filter', 'Current report']) {
    for (const columns of ['All columns', 'Reference only']) {
      const captured = captureFinanceExport(withAgent(initial(), {
        exportDraft: { ...defaultExportDraft(), scope, columns, format: 'JSON' },
      }))
      assert.equal(captured.ok, true)
      const file = selectedFinanceExport(captured.session)!
      const bytes = await file.blob!.text(), snapshot = structuredClone(file.snapshot)
      const projected = projectAgentRecord(desktop.agent_file!, 'agent_file', captured.session)
      const table = flatten(financePresentation(projected).content).find(node => node.id === 'table_2399')!
      assert.equal(table.presentation?.kind, 'table')
      if (table.presentation?.kind === 'table') {
        assert.deepEqual(table.presentation.numericColumns, columns === 'Reference only' ? []
          : scope === 'Current report' ? ['c2', 'c3'] : ['c1', 'c2', 'c3'])
        assert.equal(table.presentation.stack, true)
      }
      const expectedRows = snapshot.kind === 'receipts' ? snapshot.rows.length : snapshot.report.sources.length
      assert.equal((table.props!.rows as unknown[]).length, expectedRows)
      assert.deepEqual(file.snapshot, snapshot)
      assert.equal(await file.blob!.text(), bytes)
    }
  }
})
