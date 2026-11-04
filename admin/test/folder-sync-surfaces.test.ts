import assert from 'node:assert/strict'
import test from 'node:test'

import type { FolderSyncConflictRow } from '@nessie/schemas'

import {
  computerSyncApplying, computerSyncBadge, computerSyncState, computerSyncVisible, syncConflictGroups,
} from '../src/components/features/executors/home/computer-sync-state.js'
import type { ComputerSync } from '../src/components/features/executors/home/computer-page-model.js'
import { folderSyncChipState } from '../src/components/features/knowledge/finder/folder-sync-chip-state.js'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'

// The computer's Sync tab and its doorways (docs/standards/folder-sync.md →
// "Honest status", "Person routes"): the state is derived from the report's
// counts, never from a 2xx; the tab exists only where sync is the reader's to
// see; the Documents chip leads with what waits for the reader; and a sync
// alert opens the computer's Sync tab.

const EXECUTOR = '33333333-3333-4333-8333-333333333333'

const counts = (patch: Partial<NonNullable<ComputerSync['report']>['counts']> = {}) => ({
  entries: 10, pendingUploads: 0, pendingDownloads: 0, openConflicts: 0, waiting: 0, errors: 0, heldDeletes: 0,
  notSynced: 0, ...patch,
})

const sync = (patch: Partial<ComputerSync> = {}): ComputerSync => ({
  executorId: EXECUTOR, status: 'live', rootLabel: 'Nessie', includeSensitive: true,
  confirmedAt: '2026-11-03T10:00:00.000Z', lastReportAt: '2026-11-03T10:05:00.000Z',
  report: { state: 'up_to_date', counts: counts(), lastReconcileAt: '2026-11-03T10:05:00.000Z' },
  health: null, canManage: true, canDisable: true, conflicts: { items: [], nextCursor: null }, heldDeletes: null,
  ...patch,
})

test('the Sync tab says Up to date only when nothing is pending, waiting or in conflict', () => {
  assert.equal(computerSyncState(sync()), 'up_to_date')
  // The engine's own word does not override the counts.
  const busy = sync({ report: { state: 'up_to_date', counts: counts({ pendingDownloads: 2 }), lastReconcileAt: null } })
  assert.equal(computerSyncState(busy), 'syncing')
  const waiting = sync({ report: { state: 'up_to_date', counts: counts({ waiting: 1 }), lastReconcileAt: null } })
  assert.equal(computerSyncState(waiting), 'syncing')
  const conflicted = sync({ report: { state: 'syncing', counts: counts({ openConflicts: 1 }), lastReconcileAt: null } })
  assert.equal(computerSyncState(conflicted), 'needs_attention')
  // An entry resting in error holds a change that is in neither place: the
  // engine may still say up_to_date, the tab may not (the tray does not either).
  const failing = sync({ report: { state: 'up_to_date', counts: counts({ errors: 1 }), lastReconcileAt: null } })
  assert.equal(computerSyncState(failing), 'needs_attention')
  assert.equal(computerSyncState(sync({ report: null })), 'starting')
  assert.equal(computerSyncState(sync({ report: { state: 'disk_full', counts: counts(), lastReconcileAt: null } })),
    'disk_full')
  assert.equal(computerSyncState(sync({ status: 'requested', report: null })), 'requested')
  assert.equal(computerSyncState(sync({ status: 'paused' })), 'paused')
})

test('a resolution stays syncing until the computer acknowledges it, even after a settled report', () => {
  const pending = sync({ conflicts: { items: [{
    id: '44444444-4444-4444-8444-444444444441', clientConflictId: '44444444-4444-4444-8444-444444444442',
    kind: 'conflicted_copy', reason: 'edited_on_both_sides', state: 'resolving', resolution: 'keep_mine',
    relPath: 'Specs/Plan.md', pageId: null, copy: null, occurredAt: '2026-11-03T10:00:00.000Z',
    createdAt: '2026-11-03T10:00:00.000Z', resolvedAt: null,
  }], nextCursor: null } })
  assert.equal(computerSyncApplying(pending), true)
  assert.equal(computerSyncState(pending), 'syncing')
  pending.conflicts!.items[0]!.state = 'resolved'
  assert.equal(computerSyncApplying(pending), false)
  assert.equal(computerSyncState(pending), 'up_to_date')
})

test('the Sync tab is shown only where sync is the reader’s to see', () => {
  assert.equal(computerSyncVisible(sync()), true)
  assert.equal(computerSyncVisible(sync({ status: 'not_private' })), false)
  assert.equal(computerSyncVisible(sync({ status: 'not_requested' })), true)
  const admin = { canManage: false, conflicts: null, heldDeletes: null }
  assert.equal(computerSyncVisible(sync({ ...admin, status: 'not_requested' })), false)
  assert.equal(computerSyncVisible(sync({ ...admin, status: 'live' })), true)
  assert.equal(computerSyncVisible(null), false)
})

test('the tab badge counts the open conflicts the reader can act on', () => {
  const row = (state: 'open' | 'resolving', id: string) => ({
    id, clientConflictId: id, kind: 'conflicted_copy' as const, reason: 'edited_on_both_sides' as const, state,
    relPath: 'Specs/Plan.md', pageId: null, copy: null, occurredAt: '2026-11-03T10:00:00.000Z',
    createdAt: '2026-11-03T10:00:00.000Z', resolvedAt: null, resolution: null,
  })
  assert.equal(computerSyncBadge(sync({ conflicts: { items: [
    row('open', '44444444-4444-4444-8444-444444444441'), row('resolving', '44444444-4444-4444-8444-444444444442'),
  ], nextCursor: null } })), 1)
  // An administrator has no list; the report's count stands in.
  assert.equal(computerSyncBadge(sync({ canManage: false, conflicts: null, heldDeletes: null,
    report: { state: 'needs_attention', counts: counts({ openConflicts: 3 }), lastReconcileAt: null } })), 3)
})

test('only a file edited in both places sits under the decision; every other row is a note', () => {
  const row = (kind: FolderSyncConflictRow['kind'], reason: FolderSyncConflictRow['reason'], id: string) => ({
    id, clientConflictId: id, kind, reason, state: 'open' as const,
    relPath: 'Specs/Plan.md', pageId: null, copy: null, occurredAt: '2026-11-03T10:00:00.000Z',
    createdAt: '2026-11-03T10:00:00.000Z', resolvedAt: null, resolution: null,
  })
  const rows = [
    row('conflicted_copy', 'edited_on_both_sides', '66666666-6666-4666-8666-666666666661'),
    row('info', 'access_removed', '66666666-6666-4666-8666-666666666662'),
    row('quarantined', 'read_only_spreadsheet', '66666666-6666-4666-8666-666666666663'),
    row('info', 'moved_to_other_space', '66666666-6666-4666-8666-666666666664'),
    row('error', 'too_large', '66666666-6666-4666-8666-666666666665'),
  ]
  const { decisions, notes } = syncConflictGroups(rows)
  assert.deepEqual(decisions.map((entry) => entry.reason), ['edited_on_both_sides'])
  assert.deepEqual(notes.map((entry) => entry.reason),
    ['access_removed', 'read_only_spreadsheet', 'moved_to_other_space', 'too_large'])
})

test('the Documents chip leads with a request, then a problem, then where documents are synced', () => {
  const computer = (name: string, status: 'live' | 'paused' | 'requested' | 'error', openConflicts = 0) => ({
    executorId: `55555555-5555-4555-8555-${name.padEnd(12, '0').slice(0, 12).replace(/[^0-9a-f]/g, 'a')}`,
    name, status, openConflicts,
  })
  assert.equal(folderSyncChipState([]), null)
  const requested = folderSyncChipState([computer('Studio', 'live'), computer('Laptop', 'requested')])
  assert.equal(requested?.computer.name, 'Laptop')
  assert.equal(requested?.tone, 'warning')
  assert.match(requested?.label ?? '', /Laptop/)
  assert.equal(folderSyncChipState([computer('Studio', 'live', 2)])?.tone, 'warning')
  const synced = folderSyncChipState([computer('Studio', 'live'), computer('Laptop', 'live')])
  assert.equal(synced?.tone, 'muted')
  assert.match(synced?.label ?? '', /2/)
})

test('a folder-sync alert opens the computer’s Sync tab', () => {
  const alert = {
    id: '66666666-6666-4666-8666-666666666666', kind: 'executor_folder_sync', executorId: EXECUTOR,
    executorFolderSync: { type: 'conflict' }, readAt: null, createdAt: '2026-11-03T10:00:00.000Z',
  } as unknown as UserAlertRecord
  assert.deepEqual(getAlertLink(alert), { to: `/admin/computers/${EXECUTOR}?tab=sync` })
})
