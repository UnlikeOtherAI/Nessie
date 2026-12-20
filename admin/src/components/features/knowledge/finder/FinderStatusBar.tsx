import type { ReactNode } from 'react'
import { StorageUsageMeter } from '../StorageUsageMeter'
import { finderText } from './finder-text'
import { FolderSyncChip } from './FolderSyncChip'
import {
  UploadQueueRows,
  UploadQueueTray,
  type FinderUploads,
} from './UploadQueue'

/**
 * The strip under the columns (browser-ui.md §2) — the one Finder itself uses
 * for "12 items, 3.2 GB available". Item count on the left, organisation
 * storage on the right.
 *
 * The storage meter used to live at the bottom of the navy Knowledge sidebar.
 * That sidebar is gone, and a capacity read that only exists on a screen
 * nobody can reach is Rule zero's defect, so it moved here — the same place,
 * in the same corner, of the screen that replaced it.
 *
 * Hidden on `single`: an item count is not worth 28px on a screen showing one
 * column, and storage moves to Get Info on My Documents there.
 *
 * Beside the storage meter, the doorway to the reader's own computers that
 * keep these documents in a folder (`FolderSyncChip`): where they are synced
 * to, or the request or problem that waits for them on a computer's Sync tab.
 */

type FinderStatusBarProps = {
  /** The upload queue docks here while it is running. */
  children?: ReactNode
  /**
   * A transient sentence in place of the item count — a refused drop, a folder
   * this browser could not read. It is the status bar's because it is about
   * the column, not about a thing that is running: a toast for "drop files
   * into a folder to upload them" would be a card over the folder the person
   * is being told to use.
   */
  message?: string | null
  /** A pending or refused read has no trustworthy item count. */
  readState?: 'loading' | 'error' | 'ready'
  /** Rows in the active column. */
  itemCount: number
  /** Selected rows in the active column; 0 says nothing. */
  selectedCount?: number
  /** A virtual column has read a page of an unknown total. */
  more?: boolean
  /**
   * Organisation scope only: a project tab has no organisation quota to show,
   * and sync mirrors the team's documents, not one project's tab.
   */
  showStorage: boolean
  /** More readable folders than the root read; the person should know. */
  truncated?: boolean
}

const itemLine = (
  itemCount: number,
  selectedCount: number,
  more: boolean,
  truncated: boolean,
): string => {
  const items = finderText('statusItems',
    itemCount === 1 ? '{{count}} item' : '{{count}} items', { count: itemCount })
  const parts = [more
    ? finderText('statusShowingMore', 'Showing first {{items}}', { items }) : items]
  const clampedSelected = itemCount > 0 ? Math.min(selectedCount, itemCount) : 0
  if (clampedSelected > 0) {
    parts.push(finderText('statusSelected', '{{count}} selected', { count: clampedSelected }))
  }
  if (truncated) parts.push(finderText('statusMoreFolders', 'more folders than shown'))
  return parts.join(', ')
}

export const FinderStatusBar = ({
  children,
  itemCount,
  message = null,
  readState = 'ready',
  more = false,
  selectedCount = 0,
  showStorage,
  truncated = false,
}: FinderStatusBarProps) => (
  <div aria-busy={readState === 'loading'} className="finder-status-bar text-xs" data-finder-status-bar>
    <span
      className={message || readState === 'error' ? 'min-w-0 truncate text-[color:var(--danger-text)]' : 'min-w-0 truncate'}
      data-finder-status-message={message ? 'true' : undefined}
    >
      {message ?? (readState === 'loading' ? finderText('loadingDocuments', 'Loading documents…')
        : readState === 'error' ? finderText('couldNotLoadYourDocuments', 'Could not load your documents.')
          : itemLine(itemCount, selectedCount, more, truncated))}
    </span>
    {children ? <span className="min-w-0 flex-1">{children}</span> : null}
    {showStorage ? (
      <span className="flex min-w-0 items-center gap-3">
        <FolderSyncChip />
        <StorageUsageMeter />
      </span>
    ) : null}
  </div>
)


/**
 * Which strip the Finder actually shows.
 *
 * On `split` it is the status bar, with the upload tray docked into it. Below
 * `split` there is no status bar — an item count is not worth 28px on a screen
 * showing one column — but a running upload is, so the tray gets that row to
 * itself for exactly as long as there is something in it, and `DocumentsFinder`
 * mounts it under the header there rather than at the foot.
 */
export const FinderStatusStrip = ({
  single,
  transferRows,
  uploads,
  ...bar
}: FinderStatusBarProps & {
  single: boolean
  /** A live cross-space transfer's row, mounted beside the uploads (2D). */
  transferRows?: ReactNode
  uploads: FinderUploads
}) => {
  const tray = (
    <UploadQueueTray
      expanded={uploads.expanded}
      onToggle={uploads.toggleExpanded}
      queue={uploads.queue}
    />
  )
  return (
    <>
      {/* The expanded rows are a band of their own: `.finder-status-bar` is a
          fixed 28px row, and a list that grew inside it was drawn off the
          bottom of the window. */}
      {single ? (
        uploads.queue.entries.length > 0
          ? <div className="finder-status-bar finder-status-bar-top text-xs" data-finder-status-bar>{tray}</div>
          : null
      ) : (
        <UploadQueueRows
          expanded={uploads.expanded}
          extraRows={transferRows}
          queue={uploads.queue}
        />
      )}
      {single
        ? (
          <UploadQueueRows
            expanded={uploads.expanded}
            extraRows={transferRows}
            queue={uploads.queue}
          />
        )
        : <FinderStatusBar {...bar}>{tray}</FinderStatusBar>}
    </>
  )
}
