import { registerViewportMediaQuery, useViewport } from '../../../hooks/useViewport'

/**
 * A store's shelf geometry, stated once for every catalogue — the App Store
 * and the Agent Store draw the same grid (AGENTS.md rule zero #4).
 *
 * The class and the number are the same ladder in two notations:
 * `catalogueGridColumns` reports it as a count so "show the first two rows" is
 * computed from the layout that actually rendered. The two change together.
 *
 * Four columns at desktop, five only past 110rem — five dense columns any
 * earlier reads as a spreadsheet rather than a shelf.
 */
export const CATALOGUE_GRID_CLASS = [
  'grid gap-4 grid-cols-1',
  'min-[28rem]:grid-cols-2',
  'md:grid-cols-3',
  'xl:grid-cols-4',
  'min-[110rem]:grid-cols-5',
].join(' ')

/** The two widths the named breakpoint scale cannot express. */
export const CATALOGUE_GRID_TWO_COLUMN_QUERY = '(min-width: 28rem)'
export const CATALOGUE_GRID_FIVE_COLUMN_QUERY = '(min-width: 110rem)'

export type CatalogueGridBreakpointMatches = {
  /** ≥28rem, where a card still gets ~10rem of width in two columns. */
  twoColumns: boolean
  /** ≥48rem (md). */
  threeColumns: boolean
  /** ≥80rem (xl). */
  fourColumns: boolean
  /** ≥110rem. */
  fiveColumns: boolean
}

export const catalogueGridColumns = (matches: CatalogueGridBreakpointMatches): number => {
  if (matches.fiveColumns) return 5
  if (matches.fourColumns) return 4
  if (matches.threeColumns) return 3
  if (matches.twoColumns) return 2
  return 1
}

/** Two rows is enough of a shelf to judge it; more is a wall. */
export const CATALOGUE_SHELF_ROWS = 2

export const catalogueShelfPageSize = (columns: number): number =>
  Math.max(1, columns) * CATALOGUE_SHELF_ROWS

// Registered once, so the grid's column count in TS matches the columns CSS
// actually paints.
const TWO_COLUMN_MEDIA = 'catalogue-grid-2col'
const FIVE_COLUMN_MEDIA = 'catalogue-grid-5col'
registerViewportMediaQuery(TWO_COLUMN_MEDIA, CATALOGUE_GRID_TWO_COLUMN_QUERY)
registerViewportMediaQuery(FIVE_COLUMN_MEDIA, CATALOGUE_GRID_FIVE_COLUMN_QUERY)

/** How many cards a collapsed shelf shows at the width on screen. */
export const useCatalogueShelfPageSize = (): number => {
  const viewport = useViewport()
  return catalogueShelfPageSize(catalogueGridColumns({
    twoColumns: viewport.media?.[TWO_COLUMN_MEDIA] ?? false,
    threeColumns: viewport.atLeast.md,
    fourColumns: viewport.atLeast.xl,
    fiveColumns: viewport.media?.[FIVE_COLUMN_MEDIA] ?? false,
  }))
}

/**
 * A card's tile and the link that makes the whole tile one tab stop. The link
 * is stretched over the tile, so a card's footer action stays its own control
 * above it (`relative`, one layer up) — an anchor inside an anchor is not valid markup.
 */
export const CATALOGUE_CARD_CLASS = [
  'relative flex h-full flex-col gap-3 p-4',
  'rounded-[var(--radius-lg)] border border-[color:var(--line)] bg-[color:var(--panel)]',
  'transition-colors duration-[var(--duration-fast)]',
  'cursor-pointer hover:border-[color:var(--border-strong)] hover:bg-[color:var(--main-hover)]',
].join(' ')

export const CATALOGUE_CARD_LINK_CLASS = [
  'line-clamp-2 text-[0.9375rem] font-semibold leading-5',
  'text-[color:var(--tx)]',
  'after:absolute after:inset-0 after:content-[""]',
  'focus-visible:outline-none focus-visible:after:ring-2',
  'focus-visible:after:ring-[color:var(--accent)]',
  'focus-visible:after:rounded-[var(--radius-lg)]',
].join(' ')

/** A card's footer action: compact, and above the stretched link. */
export const CATALOGUE_CARD_ACTION_CLASS = {
  primary: 'admin-button admin-button-compact admin-button-primary',
  secondary: 'admin-button admin-button-compact admin-button-secondary',
} as const
