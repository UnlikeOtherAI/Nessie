import assert from 'node:assert/strict'
import test from 'node:test'
import type { T3SessionList } from '@nessie/schemas'
import { recentT3Sessions } from '../src/lib/recent-t3-sessions'

const row = (id: string, updatedAt: string, running = false) => ({ id, title: id, updatedAt, running })
const list = (label: string, environmentId: string, rows: ReturnType<typeof row>[]): T3SessionList => ({
  executorId: '50000000-0000-4000-8000-000000000002', label,
  enabled: true, available: true, serviceOnly: false, snapshot: { environmentId, more: false, rows },
})

test('Dev shows the latest local T3 sessions across machines and deduplicates the same thread', () => {
  const mac = list('Mac mini', '40000000-0000-4000-8000-000000000001', [
    row('mac-latest', '2026-12-13T17:02:00.000Z'), row('shared.id', '2026-12-13T17:01:00.000Z'),
  ])
  const windows = list('Maxis', '40000000-0000-4000-8000-000000000002', [
    row('windows-latest', '2026-12-13T17:03:00.000Z', true), row('windows-old', '2026-12-13T17:00:00.000Z'),
  ])
  const duplicate = list('Other computer', mac.snapshot!.environmentId, [
    row('shared.id', '2026-12-13T16:59:00.000Z'),
  ])
  const rows = recentT3Sessions([mac, duplicate, windows, { ...windows, available: false }])
  assert.deepEqual(rows.map(result => result.id), ['windows-latest', 'mac-latest', 'shared.id', 'windows-old'])
  assert.equal(rows[0]?.machine, 'Maxis')
  assert.equal(rows[0]?.running, true)
  assert.match(rows[2]!.url, /\/shared%2Eid$/u)
})
