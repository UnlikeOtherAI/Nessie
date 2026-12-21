import { resumeT3Lists } from '../src/lib/resume-t3-lists'
import assert from 'node:assert/strict'
import test from 'node:test'
import type { T3LocalSessionRow, T3SessionList } from '@nessie/schemas'
import {
  formatT3RelativeTime,
  formatT3WorkingDuration,
  partitionT3Sessions,
  recentT3Sessions,
} from '../src/lib/recent-t3-sessions'

const row = (
  id: string,
  updatedAt: string,
  running = false,
  extra: Partial<T3LocalSessionRow> = {},
): T3LocalSessionRow => ({ id, title: id, updatedAt, running, ...extra })

const list = (label: string, environmentId: string, rows: T3LocalSessionRow[]): T3SessionList => ({
  executorId: '50000000-0000-4000-8000-000000000002',
  label,
  enabled: true,
  available: true,
  serviceOnly: false,
  snapshot: { environmentId, more: false, rows },
})

test('Dev shows the latest local T3 sessions across machines and deduplicates the same thread', () => {
  const mac = list('Mac mini', '40000000-0000-4000-8000-000000000001', [
    row('mac-latest', '2026-12-13T17:02:00.000Z'),
    row('shared.id', '2026-12-13T17:01:00.000Z'),
  ])
  const windows = list('Maxis', '40000000-0000-4000-8000-000000000002', [
    row('windows-latest', '2026-12-13T17:03:00.000Z', true),
    row('windows-old', '2026-12-13T17:00:00.000Z'),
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

test('partitionT3Sessions preserves T3 mobile sections, sorting, project badges and provider metadata', () => {
  const now = Date.parse('2026-12-15T00:10:00.000Z')
  const maxis = list('Maxis', '40000000-0000-4000-8000-000000000002', [
    row('speed-up', '2026-12-15T00:09:00.000Z', false, {
      section: 'active', status: 'ready', projectMonogram: 'NE', projectColor: 'sky',
      provider: 'antigravity', model: 'gemini-4-neon', pullRequestCount: 7,
    }),
    row('free-mac', '2026-12-15T00:09:00.000Z', true, {
      section: 'working', status: 'working', workingStartedAt: '2026-12-15T00:09:00.000Z',
      isScratch: true, provider: 'antigravity',
    }),
    row('settled-1', '2026-12-15T00:08:00.000Z', false, {
      section: 'settled', status: 'ready', settledAt: '2026-12-15T00:08:00.000Z',
      projectMonogram: 'HE', projectColor: 'violet', provider: 'codex',
    }),
  ])
  const mac = list("Ondrej's Mac mini", '40000000-0000-4000-8000-000000000001', [
    row('handoff', '2026-12-14T21:10:00.000Z', false, {
      section: 'active', status: 'input', projectMonogram: 'UR', projectColor: 'rose',
      provider: 'codex', pullRequestCount: 5,
    }),
    row('iphone-audit', '2026-12-15T00:04:00.000Z', true, {
      section: 'working', status: 'working', workingStartedAt: '2026-12-15T00:04:00.000Z',
      projectMonogram: 'NE', projectColor: 'sky', provider: 'antigravity',
    }),
  ])

  const partitioned = partitionT3Sessions([maxis, mac], now)
  assert.deepEqual(partitioned.active.map(r => r.id), ['speed-up', 'handoff'])
  assert.deepEqual(partitioned.working.map(r => r.id), ['free-mac', 'iphone-audit'])
  assert.deepEqual(partitioned.settled.map(r => r.id), ['settled-1'])
  assert.equal(partitioned.active[0]?.pullRequestCount, 7)
  assert.equal(partitioned.active[1]?.status, 'input')
  assert.equal(formatT3RelativeTime('2026-12-15T00:09:00.000Z', now), '1m')
  assert.equal(formatT3RelativeTime('2026-12-14T21:10:00.000Z', now), '3h')
  assert.equal(formatT3WorkingDuration('2026-12-15T00:04:00.000Z', now), '6m')
})

test('a renewing feed retains the newest list within one environment without retaining write access', () => {
  const feed = { ...list('Maxis', 'env', [row('current', '2026-12-13T17:02:00.000Z')]),
    snapshotSequence: '18446744073709551619' }
  const outdated = { ...list('Maxis', 'env', []), snapshotSequence: '18446744073709551618' }
  for (const reply of [outdated, { ...outdated, snapshot: null }]) {
    const saved = resumeT3Lists([feed], [reply])[0]
    assert.equal(saved?.snapshot?.rows[0]?.id, 'current')
    assert.equal(saved?.snapshot?.rows[0]?.canOrganize, false)
    assert.equal(saved?.snapshotSequence, feed.snapshotSequence)
  }
  for (const current of [list('Maxis', 'other', []), { ...outdated, enabled: false },
    { ...outdated, available: false }, { ...outdated, serviceOnly: true },
    { ...outdated, snapshotSequence: '18446744073709551620' }]) {
    assert.deepEqual(resumeT3Lists([feed], [current]), [current])
  }
})
