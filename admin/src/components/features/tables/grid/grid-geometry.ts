import type { CSSProperties } from 'react'

// The grid's fixed measures. The grid is its own stacking context (`isolate`),
// so these layers order its sticky parts among themselves and nothing else.

/** The row-number gutter on the left. */
export const GUTTER_WIDTH = 56
export const HEADER_HEIGHT = 34
/** A row: 32 px under a mouse, as a spreadsheet's are; 44 px under a finger. */
export const rowHeight = (coarsePointer: boolean): number => coarsePointer ? 44 : 32
export const FOOTER_HEIGHT = 34
/** Rows drawn beyond what is on screen, so a fast scroll is not blank. */
export const OVERSCAN_ROWS = 10
/** A further page is read when the last row drawn is this close to the end of what is loaded. */
export const LOAD_AHEAD_ROWS = 40
export const SKELETON_ROWS = 8

export const GRID_LAYERS = { cell: 0, stickyCell: 1, editing: 2, header: 3, stickyHeader: 4 } as const

/**
 * A part that stays in place while the rest scrolls sideways: the gutter at
 * the left edge, the first data column just after it. In the header and the
 * footer it sits above the header's own layer.
 */
export const stickyStyle = (left: number, where: 'body' | 'header'): CSSProperties => ({
  position: 'sticky',
  left,
  zIndex: where === 'header' ? GRID_LAYERS.stickyHeader : GRID_LAYERS.stickyCell,
})
