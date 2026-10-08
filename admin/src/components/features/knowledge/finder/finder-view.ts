import { useCallback, useState } from 'react'
import type { ScreenBarIcon } from '@nessie/screen-bar'
import type { NavigationStyle } from '../../../../lib/navigation-style'
import { getCookie, getStoredJson, setStoredJson } from '../../../../lib/storage'
import type { ColumnResizeConfig } from '../../../shared/column-browser/ColumnBrowserColumn'
import { finderText } from './finder-text'

/**
 * What the URL says the browser is showing: which view, and which folder.
 *
 * Three view modes: tree, columns and list.
 *
 * `column` becomes `columns`; `full` *is* `list`, so it keeps the rows and
 * loses the name. Tree is the guided all-folders view and the first-class
 * entry in the Finder view switcher.
 */
export const FINDER_VIEWS = ['tree', 'columns', 'list'] as const

export type FinderView = (typeof FINDER_VIEWS)[number]

export const DEFAULT_FINDER_VIEW: FinderView = 'columns'

/**
 * The classic view this device last used, Columns or List. Choosing Tree does
 * not overwrite it, so a reader who returns to Classic finds the view they
 * left. (Before the navigation style existed it held Tree too, which
 * `resolveFinderDefaultView` still honours for someone who has not chosen.)
 */
export const FINDER_VIEW_COOKIE = 'knowledgeViewMode'

export const isFinderView = (value: string | null | undefined): value is FinderView =>
  FINDER_VIEWS.some((view) => view === value)

/**
 * The cookie is shared with the vocabulary it had before, because a person who
 * chose "Column" last week must not be handed the default this week. A stored
 * value is read through this once and migrated to the current view vocabulary.
 */
export const migrateStoredFinderView = (stored: string | null | undefined): FinderView => {
  if (isFinderView(stored)) return stored
  switch (stored) {
    case 'column':
      return 'columns'
    case 'full':
      return 'list'
    default:
      return DEFAULT_FINDER_VIEW
  }
}

/**
 * The view the Finder opens in when the address names none, on every host: the
 * Documents section, and a project's Docs tab, whose tree is published into
 * the Projects menu.
 *
 * The reader's navigation style presets it. Tree opens the Tree view. Classic
 * opens a classic browser view: the one this device last used when that is
 * Columns or List, otherwise Columns. Someone who has never chosen a style
 * (`chosen` undefined) keeps what this device last used, Tree included, as
 * they did before the preference existed; their first choice, in Appearance or
 * on the view strip, takes over.
 */
export const resolveFinderDefaultView = (input: {
  chosen: NavigationStyle | undefined
  stored: string | null | undefined
}): FinderView => {
  const remembered = migrateStoredFinderView(input.stored)
  if (input.chosen === undefined) return remembered
  if (input.chosen === 'tree') return 'tree'
  return remembered === 'tree' ? DEFAULT_FINDER_VIEW : remembered
}

export const finderViewOptions = (): Array<{
  icon: ScreenBarIcon
  label: string
  title: string
  value: FinderView
}> => [
  {
    icon: 'listTree',
    label: finderText('viewTree', 'Tree'),
    title: finderText('viewTreeTitle', 'Browse all folders in one guided tree'),
    value: 'tree',
  },
  {
    icon: 'columns',
    label: finderText('viewColumns', 'Columns'),
    title: finderText('viewColumnsTitle', 'Browse folders in sliding columns'),
    value: 'columns',
  },
  {
    icon: 'list',
    label: finderText('viewList', 'List'),
    title: finderText('viewListTitle', 'One folder at a time, with size, date and kind'),
    value: 'list',
  },
]

/**
 * What the Finder's screen is titled. The screen names the Knowledge surface;
 * the browse column and selected listing name the navigation and current data.
 */
export const finderBarTitle = ({
  deepestFolderTitle,
  spaceName,
  virtualKind,
}: {
  deepestFolderTitle: string | undefined
  spaceName: string | undefined
  virtualKind: 'latest' | 'shared-with-me' | null
}): string => {
  if (virtualKind || (!deepestFolderTitle && !spaceName)) return finderText('knowledgeRoot', 'Docs')
  return deepestFolderTitle ?? spaceName ?? finderText('knowledgeRoot', 'Docs')
}

// ── Column widths ───────────────────────────────────────────────────────────
//
// The other half of "what the browser is showing". Every separator is
// resizable and each column's width is its own, keyed by the column's *slot*
// — root, the virtual listing, depth:0, depth:1, … — never by page or space
// id: "the second column is too narrow" is about the position, and a map that
// grew a key per folder anybody ever opened would be a leak. The set is one
// JSON object in localStorage; the retired single-width cookie is read once
// as the starting width for people who already sized their columns, then the
// store owns it. Every value comes back through the clamp, so a hand-edited
// store cannot produce a 4px column.

export const FINDER_COLUMN_WIDTH_COOKIE = 'knowledgeColumnWidth'
export const FINDER_COLUMN_WIDTHS_KEY = 'nessie.admin.knowledgeColumnWidths'
export const MIN_COLUMN_WIDTH = 300
export const MAX_COLUMN_WIDTH = 720
export const DEFAULT_COLUMN_WIDTH = 320

export const clampColumnWidth = (value: number): number =>
  Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, value))

/** The slots a width can be stored under: a position, never a folder's id. */
export type FinderColumnSlot = 'root' | 'virtual' | `depth:${number}`

export type FinderColumnWidths = Partial<Record<FinderColumnSlot, number>>

const FINDER_COLUMN_SLOT = /^(?:root|virtual|depth:\d+)$/

/** The parsed store, with junk keys and out-of-range values already dropped. */
export const parseFinderColumnWidths = (parsed: unknown): FinderColumnWidths => {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const widths: FinderColumnWidths = {}
  for (const [slot, value] of Object.entries(parsed)) {
    if (!FINDER_COLUMN_SLOT.test(slot)) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue
    widths[slot as FinderColumnSlot] = clampColumnWidth(value)
  }
  return widths
}

/** The stored map, tolerating a blocked store and a hand-edited one. */
export const readFinderColumnWidths = (): FinderColumnWidths =>
  parseFinderColumnWidths(getStoredJson(FINDER_COLUMN_WIDTHS_KEY))

/** One slot's width merged into the map, for the commit write. */
export const withFinderColumnWidth = (
  widths: FinderColumnWidths,
  slot: FinderColumnSlot,
  width: number,
): FinderColumnWidths => ({ ...widths, [slot]: clampColumnWidth(width) })

/**
 * What a slot renders at: its live (not yet committed) drag width, else its
 * stored width, else the legacy cookie's single width — the migration's
 * starting point — which itself defaults to `DEFAULT_COLUMN_WIDTH`.
 */
export const resolveFinderColumnWidth = (
  stored: FinderColumnWidths,
  live: FinderColumnWidths,
  legacyWidth: number,
  slot: FinderColumnSlot,
): number => live[slot] ?? stored[slot] ?? legacyWidth

/** The retired single-width cookie, kept only as the migration's starting point. */
const readLegacyColumnWidth = (): number => {
  const stored = Number(getCookie(FINDER_COLUMN_WIDTH_COOKIE))
  return Number.isFinite(stored) && stored > 0 ? clampColumnWidth(stored) : DEFAULT_COLUMN_WIDTH
}

/** Per-slot widths, and each column's resize-handle contract. */
export const useFinderColumnWidths = () => {
  // The persisted half is read once; from the first drag the live map wins,
  // and a commit re-reads the store before writing so two tabs cannot
  // clobber each other's other slots.
  const [stored] = useState(readFinderColumnWidths)
  const [legacyWidth] = useState(readLegacyColumnWidth)
  const [live, setLive] = useState<FinderColumnWidths>({})

  const widthFor = useCallback(
    (slot: FinderColumnSlot): number =>
      resolveFinderColumnWidth(stored, live, legacyWidth, slot),
    [legacyWidth, live, stored],
  )

  const resizeFor = useCallback(
    (slot: FinderColumnSlot): ColumnResizeConfig => ({
      max: MAX_COLUMN_WIDTH,
      min: MIN_COLUMN_WIDTH,
      // Committed on release, not on every pixel: a localStorage write per
      // mousemove is a localStorage write per mousemove.
      onResize: (next, commit) => {
        setLive((current) => ({ ...current, [slot]: next }))
        if (commit) {
          setStoredJson(
            FINDER_COLUMN_WIDTHS_KEY,
            withFinderColumnWidth(readFinderColumnWidths(), slot, next),
          )
        }
      },
      width: widthFor(slot),
    }),
    [widthFor],
  )

  return { resizeFor, widthFor }
}
