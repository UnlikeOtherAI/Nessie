import { SkeletonBlock } from '../../../primitives/Skeleton'

/**
 * Tiles the width of a desktop icon: thirteen across a 2000 px window, seven
 * at 1280 px, three on a 390 px phone. The track is the tile's own minimum, so
 * the count follows the room the conversation has, not the window.
 */
export const FILES_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2'

/** The Files pane's own inset, shared by the panel and the placeholder that stands in for it. */
export const FILES_PANE = 'px-[var(--page-gutter)] pb-5 pt-2'

/** As many placeholders as fill the first screen on a wide window. */
const SKELETON_TILES = 26

/** The grid of tiles a first page of files will fill. Named when a read is in flight, silent otherwise. */
export const ChannelFilesSkeleton = ({ label }: { label?: string }) => (
  <div aria-busy="true" aria-label={label} data-testid="channel-files-loading" role={label ? 'status' : 'presentation'}>
    <div aria-hidden="true" className={FILES_GRID}>
      {Array.from({ length: SKELETON_TILES }, (_, index) => (
        <div className="flex flex-col gap-1.5 p-1.5" key={index}>
          <SkeletonBlock className="aspect-square w-full rounded-[var(--radius-sm)]" />
          <SkeletonBlock className="mx-auto h-3 w-3/4" />
        </div>
      ))}
    </div>
  </div>
)

/**
 * The Files pane while its code loads: the frame the panel draws for its own
 * first read (the caption line held open, then the tiles), so nothing moves
 * when the panel takes over. Marked like every loading chunk, so a browser
 * suite's settle waits for the panel (`RouteLoading`).
 */
export const ChannelFilesPlaceholder = () => (
  <div className={FILES_PANE} data-route-loading="">
    <div className="min-h-11" />
    <ChannelFilesSkeleton />
  </div>
)
