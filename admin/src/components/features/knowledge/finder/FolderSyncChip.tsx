import { useFolderSyncComputers } from '../../../../facades/executors/folder-sync'
import { computerPath } from '../../../../navigation/computers'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { folderSyncChipState } from './folder-sync-chip-state'

/**
 * Documents' doorway to a computer's Sync tab, in the strip under the
 * columns. Only the reader's own computers in the selected team are asked
 * about (`GET /api/v1/executors/folder-sync`), so it never names somebody else's.
 */
export const FolderSyncChip = () => {
  const navigate = useOpenRoute()
  const computers = useFolderSyncComputers()
  const state = folderSyncChipState(computers.data?.computers ?? [])
  if (!state) return null
  return (
    <button
      className="flex min-w-0 shrink items-center rounded-full focus-visible:outline-2"
      data-folder-sync-chip
      onClick={() => void navigate(`${computerPath(state.computer.executorId)}?tab=sync`)}
      type="button"
    >
      <Pill className="min-w-0 gap-1.5" size="sm" tone={state.tone} uppercase={false}>
        <Icon name="refresh" size="xs" />
        <span className="truncate">{state.label}</span>
      </Pill>
    </button>
  )
}
