import { displayT3Lists, resumeT3Lists } from '../src/lib/resume-t3-lists'
import assert from 'node:assert/strict'
import test from 'node:test'
import type { T3LocalSessionRow, T3SessionList } from '@nessie/schemas'
import {
  formatT3RelativeTime,
  formatT3WorkingDuration,
  partitionT3Sessions,
  recentT3Sessions,
  t3EmptyReason,
  t3IncompleteHosts,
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

test('a failed refresh leaves saved T3 rows readable without changing the live response', () => {
  const feed = list('Maxis', 'env', [])
  const live = { ...row('current', '2026-12-13T17:02:00.000Z'), canOrganize: true }
  feed.snapshot!.rows.push(live)
  const projected = displayT3Lists([feed, { ...feed, snapshot: null }])
  assert.deepEqual(projected[0]?.snapshot?.rows, [{ ...live, canOrganize: false }])
  assert.equal(projected[1]?.snapshot, null)
  assert.equal(feed.snapshot!.rows[0]?.canOrganize, true)
})

test('the last known sessions stay until the computer reports again, without retaining write access', () => {
  const at = (value: T3SessionList, observedAt: string, snapshotSequence: string): T3SessionList => ({
    ...value, snapshotSequence, snapshot: { ...value.snapshot!, observedAt },
  })
  const feed = at(list('Maxis', 'env', [row('current', '2026-12-13T17:02:00.000Z', true, {
    section: 'working', status: 'working', workingStartedAt: '2026-12-13T17:01:00.000Z',
  })]), '2026-12-13T17:02:00.000Z', '18446744073709551619')
  const late = at(list('Maxis', 'env', []), '2026-12-13T17:00:00.000Z', '18446744073709551618')
  for (const reply of [late, { ...late, snapshot: null }]) {
    const saved = resumeT3Lists([feed], [reply])[0]
    assert.equal(saved?.snapshot?.rows[0]?.id, 'current')
    assert.equal(saved?.snapshot?.rows[0]?.status, 'working')
    assert.equal(saved?.snapshot?.rows[0]?.canOrganize, false)
    assert.equal(saved?.snapshotSequence, feed.snapshotSequence)
  }
  // A computer that stopped answering keeps its rows, but nobody can say they are still working.
  const offline = resumeT3Lists([feed], [{ ...feed, available: false, snapshot: null }])[0]!
  assert.equal(offline.available, false)
  const kept = partitionT3Sessions([offline])
  assert.deepEqual([kept.active.map(result => result.id), kept.working], [['current'], []])
  assert.equal(kept.active[0]?.status, 'ready')
  assert.equal(kept.active[0]?.canOrganize, false)
  // A new list, a restarted feed, another environment, or a list switched off replaces the saved one.
  for (const current of [
    at(late, '2026-12-13T17:03:00.000Z', '18446744073709551620'),
    at(late, '2026-12-13T17:03:00.000Z', '1'),
    list('Maxis', 'other', []),
    { ...late, enabled: false, snapshot: null },
    { ...late, serviceOnly: true, snapshot: null },
  ]) assert.deepEqual(resumeT3Lists([feed], [current]), [current])
  assert.deepEqual(resumeT3Lists([feed], []), [])
})

test('an empty T3 list says why nothing is shown', () => {
  const ready = list('Maxis', 'env', [])
  const quiet = { ...ready, snapshot: null }
  assert.equal(t3EmptyReason([]), 'off')
  assert.equal(t3EmptyReason([{ ...quiet, enabled: false }]), 'off')
  assert.equal(t3EmptyReason([{ ...quiet, serviceOnly: true }]), 'serviceOnly')
  assert.equal(t3EmptyReason([ready, quiet]), 'waiting')
  const offline = { ...quiet, available: false }
  assert.equal(t3EmptyReason([ready, offline]), 'paused')
  assert.deepEqual(t3IncompleteHosts([ready, quiet, offline]), [quiet, offline])
  assert.equal(t3EmptyReason([{ ...quiet, available: false }]), 'paused')
})
