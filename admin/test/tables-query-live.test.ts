import assert from 'node:assert/strict'
import test from 'node:test'

import type { TableHistoryEntry, TableRow } from '@nessie/schemas'
import {
  AGENT_LINE_MS, cellKey, changedCells, flashes, FLASH_WINDOW_MS, updatingAgent,
} from '../src/components/features/tables/query/live/live-changes'

// Live changes: the cells that moved on flash once, and an agent at work is
// named only while its writes are arriving.

const row = (id: string, version: number, values: TableRow['values']): TableRow => ({ id, version, values })

test('only cells of rows that moved on flash; a row new to the screen does not', () => {
  const before = [row('a', 1, { name: 'Kettle', town: 'York' }), row('b', 3, { name: 'Lantern', town: null })]
  const after = [row('a', 2, { name: 'Kettle', town: 'Leeds' }), row('b', 3, { name: 'Lantern', town: null }),
    row('c', 1, { name: 'Ropewalk' })]
  assert.deepEqual([...changedCells(before, after)], [cellKey('a', 'town')])
  assert.deepEqual([...changedCells(before, [row('b', 4, { name: 'Lantern' })])], [],
    'a cell that was empty and is still empty did not change')
})

const entry = (seq: number, actor: TableHistoryEntry['actor']): TableHistoryEntry => ({
  seq, at: '2026-11-17T09:00:00Z', actor, runId: null, tableId: '7e000000-0000-4000-8000-000000000001',
  kind: 'rows.update', rowCount: 1, detail: {}, restorable: false,
})
const scout = { actor: 'agent:s', kind: 'agent' as const, id: 's', name: 'Scout' }
const asha = { actor: 'user:a', kind: 'user' as const, id: 'a', name: 'Asha' }

test('the agent line names the agent behind the change just heard, for a while', () => {
  const heard = { seq: 7, at: 1_000 }
  assert.equal(updatingAgent({ latest: entry(7, scout), heard, now: 2_000 }), 'Scout')
  assert.equal(updatingAgent({ latest: entry(7, asha), heard, now: 2_000 }), null, 'a person is not an agent at work')
  assert.equal(updatingAgent({ latest: entry(6, scout), heard, now: 2_000 }), null, 'history not yet caught up')
  assert.equal(updatingAgent({ latest: entry(7, scout), heard, now: 1_000 + AGENT_LINE_MS + 1 }), null)
  assert.equal(updatingAgent({ latest: entry(7, scout), heard: null, now: 2_000 }), null)
  assert.equal(flashes(1_000, 1_000 + FLASH_WINDOW_MS), true)
  assert.equal(flashes(1_000, 1_000 + FLASH_WINDOW_MS + 1), false)
  assert.equal(flashes(null, 0), false)
})
