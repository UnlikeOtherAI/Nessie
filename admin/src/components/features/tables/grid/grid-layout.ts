import type { TableFooterSummary, TableViewLayout } from '@nessie/schemas'

// Where the grid's own layout is kept: column widths and the footer's totals.
// A saved view keeps them with its layout, for everyone who opens it; All rows
// keeps them per person, in this browser.
// docs/plans/2026-11-17-team-databases/interface.md → "Footer"; data-and-queries.md → "Saved views"

export type GridLayout = {
  widths: Record<string, number>
  footer: Record<string, TableFooterSummary>
}

export const EMPTY_GRID_LAYOUT: GridLayout = { widths: {}, footer: {} }

const storageKey = (tableId: string): string => `nessie.tables.grid-layout.${tableId}`

const isLayout = (value: unknown): value is GridLayout => {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<GridLayout>
  return typeof candidate.widths === 'object' && candidate.widths !== null
    && typeof candidate.footer === 'object' && candidate.footer !== null
}

/** All rows' layout for this person, or an empty one when the browser keeps nothing (or cannot). */
export const readStoredLayout = (tableId: string, storage: Pick<Storage, 'getItem'> | null): GridLayout => {
  try {
    const raw = storage?.getItem(storageKey(tableId))
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return isLayout(parsed) ? parsed : EMPTY_GRID_LAYOUT
  } catch {
    return EMPTY_GRID_LAYOUT
  }
}

/** Keep All rows' layout; a browser that refuses storage keeps it for this visit only. */
export const writeStoredLayout = (tableId: string, layout: GridLayout, storage: Pick<Storage, 'setItem'> | null) => {
  try {
    storage?.setItem(storageKey(tableId), JSON.stringify(layout))
  } catch {
    // Private windows and full storage: the layout lasts as long as the page.
  }
}

/** The browser's storage, when there is one this page may use. */
export const browserStorage = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** A view's layout as the grid reads it. */
export const layoutOfView = (layout: TableViewLayout): GridLayout => ({ widths: layout.widths, footer: layout.footer })

/** A view's layout with the grid's part of it replaced. */
export const viewLayoutWith = (layout: TableViewLayout, grid: GridLayout): TableViewLayout =>
  ({ ...layout, widths: grid.widths, footer: grid.footer })
