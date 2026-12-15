import { columnIndexToLabel, formatA1Range } from '@nessie/schemas'
import type { CollabCellsAnchor, CollabLocation } from '@nessie/schemas'

/** The `presence` namespace's translator, as `useTranslation('presence')` hands it out. */
export type PresenceTranslate = (key: string, options?: Record<string, unknown>) => string

/** `B2` for a cursor, `B2:D40` for a selection wider than one cell. */
export const cellsLabel = (anchor: CollabCellsAnchor): string => {
  const { selection, cursor } = anchor
  const single = selection.r0 === selection.r1 && selection.c0 === selection.c1
  if (single && cursor) return `${columnIndexToLabel(cursor.c)}${cursor.r}`
  return formatA1Range(selection)
}

/**
 * A location, in words, in the reader's language — the one renderer for the
 * strip, the popover, the gutter flag and the overlay's tooltip. One catalog
 * key per `(mode, anchor kind)` cell, so every language phrases each cell on
 * its own rather than gluing a verb to a noun.
 */
export const locationText = (location: CollabLocation, t: PresenceTranslate): string => {
  if (location.mode === 'idle') return t('location.idle')
  const { anchor } = location
  if (!anchor) return t(`location.${location.mode}.whole`)
  if (anchor.kind === 'file') return t(`location.${location.mode}.section`, { heading: anchor.path })
  if (anchor.kind === 'section') {
    return t(`location.${location.mode}.section`, { heading: anchor.headingText })
  }
  const cells = cellsLabel(anchor)
  return t(`location.${location.mode}.cells`, {
    sheet: anchor.sheetName ?? String(anchor.sheet + 1),
    cell: cells,
    range: cells,
  })
}
