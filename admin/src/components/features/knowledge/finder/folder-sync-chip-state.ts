import type { FolderSyncComputersResponse } from '@nessie/schemas'
import type { PillTone } from '../../../primitives/Pill'
import { finderText } from './finder-text'

type SyncComputer = FolderSyncComputersResponse['computers'][number]

type ChipState = { computer: SyncComputer; label: string; tone: PillTone }

/**
 * The one line the Documents strip says about the reader's computers that
 * keep these documents in a folder: a request waiting for them first, then a
 * sync that needs them, then where the documents are synced to. Nothing when
 * no computer of theirs syncs.
 */
export const folderSyncChipState = (computers: SyncComputer[]): ChipState | null => {
  const requested = computers.find((entry) => entry.status === 'requested')
  if (requested) {
    return { computer: requested, tone: 'warning',
      label: finderText('syncRequested', 'Sync requested on {{name}} — Allow', { name: requested.name }) }
  }
  const attention = computers.find((entry) => entry.status === 'needs_reauthorization' || entry.status === 'error'
    || (entry.openConflicts > 0 && (entry.status === 'live' || entry.status === 'paused')))
  if (attention) {
    return { computer: attention, tone: 'warning',
      label: finderText('syncNeedsYou', 'Sync needs you on {{name}}', { name: attention.name }) }
  }
  const live = computers.filter((entry) => entry.status === 'live')
  const [first] = live
  if (first) {
    return { computer: first, tone: 'muted', label: live.length === 1
      ? finderText('syncedToOne', 'Synced to {{name}}', { name: first.name })
      : finderText('syncedTo', 'Synced to {{count}} computers', { count: live.length }) }
  }
  const paused = computers.find((entry) => entry.status === 'paused')
  return paused
    ? { computer: paused, tone: 'muted', label: finderText('syncPaused', 'Sync paused on {{name}}', { name: paused.name }) }
    : null
}
