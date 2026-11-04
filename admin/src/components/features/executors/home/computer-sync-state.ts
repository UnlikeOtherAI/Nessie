// What a computer's document sync is doing, in the words its Sync tab uses.
// Derived from the computer's last report counts, never from a 2xx: the tab
// says "Up to date" only when nothing is pending, waiting or in conflict
// (`folderSyncCountsAreSettled`, docs/standards/folder-sync.md → "Honest
// status"), whatever the engine's own state word says.

import { folderSyncCountsAreSettled, type FolderSyncConflictRow } from '@nessie/schemas'
import type { PillTone } from '../../../primitives/Pill'
import type { ComputerSync } from './computer-page-model'

export type ComputerSyncState =
  | 'disabled'
  | 'disk_full'
  | 'error'
  | 'needs_attention'
  | 'needs_reauthorization'
  | 'not_requested'
  | 'offline'
  | 'paused'
  | 'requested'
  | 'root_missing'
  | 'starting'
  | 'syncing'
  | 'up_to_date'

export const COMPUTER_SYNC_TONES: Record<ComputerSyncState, PillTone> = {
  disabled: 'muted',
  disk_full: 'danger',
  error: 'danger',
  needs_attention: 'warning',
  needs_reauthorization: 'danger',
  not_requested: 'muted',
  offline: 'muted',
  paused: 'muted',
  requested: 'warning',
  root_missing: 'danger',
  starting: 'info',
  syncing: 'info',
  up_to_date: 'success',
}

/** Files still to move either way, or waiting for an app to let go of them. */
export const computerSyncPending = (sync: ComputerSync): number => {
  const counts = sync.report?.counts
  return counts ? counts.pendingUploads + counts.pendingDownloads + counts.waiting : 0
}

/** A choice remains pending until the computer acknowledges applying it. */
export const computerSyncApplying = (sync: ComputerSync): boolean =>
  sync.conflicts?.items.some((row) => row.state === 'resolving') ?? false

export const computerSyncState = (sync: ComputerSync): ComputerSyncState => {
  if (sync.status !== 'live') return sync.status === 'not_private' ? 'disabled' : sync.status
  const report = sync.report
  if (!report) return 'starting'
  if (report.state === 'root_missing' || report.state === 'disk_full'
    || report.state === 'offline' || report.state === 'paused') return report.state
  if (report.state === 'needs_reauthorization') return 'needs_reauthorization'
  const { counts } = report
  if (counts.openConflicts > 0 || counts.heldDeletes > 0 || counts.errors > 0) return 'needs_attention'
  if (computerSyncApplying(sync) || !folderSyncCountsAreSettled(counts)) return 'syncing'
  if (report.state === 'up_to_date') return 'up_to_date'
  return report.state === 'syncing' || report.state === 'needs_attention' ? 'syncing' : 'starting'
}

/**
 * Whether the page shows a Sync tab: never on a shared computer, and for an
 * administrator who is not the owner only once the computer has asked — a
 * computer that never asked has nothing for them to see or turn off.
 */
export const computerSyncVisible = (sync: ComputerSync | null | undefined): sync is ComputerSync =>
  Boolean(sync && sync.status !== 'not_private' && (sync.canManage || sync.status !== 'not_requested'))

/** Rows still waiting for the owner's choice (not those already being applied). */
export const openSyncConflicts = (sync: ComputerSync): FolderSyncConflictRow[] =>
  sync.conflicts?.items.filter((row) => row.state === 'open') ?? []

/**
 * The rows as the tab groups them: a file edited in both places is the only
 * decision (Keep mine or Keep Nessie's); everything else is a note to read and
 * dismiss — an edit kept beside a read-only file, a space that went away, a
 * file too large to sync.
 */
export const syncConflictGroups = (rows: readonly FolderSyncConflictRow[]): {
  decisions: FolderSyncConflictRow[]; notes: FolderSyncConflictRow[]
} => ({
  decisions: rows.filter((row) => row.kind === 'conflicted_copy'),
  notes: rows.filter((row) => row.kind !== 'conflicted_copy'),
})

/** The tab's badge: open conflicts, as the owner's list has them or the report counts them. */
export const computerSyncBadge = (sync: ComputerSync): number =>
  sync.conflicts ? openSyncConflicts(sync).length : sync.report?.counts.openConflicts ?? 0
