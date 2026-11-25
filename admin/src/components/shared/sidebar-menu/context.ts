import { createContext, useContext } from 'react'

import type { SidebarMenuExpansionController, SidebarMenuItem, SidebarMenuRow } from './model'

/** What every row of one menu shares, handed down rather than passed along. */
export type SidebarMenuContextValue = {
  expansion: SidebarMenuExpansionController
  menuId: string
  menuLabel: string
  /** The row whose "⋯" is open; one at a time. */
  openMenuRowId: string | null
  prewarm: (to: string) => void
  setOpenMenuRowId: (rowId: string | null) => void
  /** Drawn inside the native shell, where a finger presses and marks are larger. */
  touch: boolean
  unreadLabel: (count: number) => string
  starActionsInMenu?: boolean
}

export const SidebarMenuContext = createContext<SidebarMenuContextValue | null>(null)

export const useSidebarMenu = (): SidebarMenuContextValue => {
  const value = useContext(SidebarMenuContext)
  if (!value) throw new Error('a sidebar menu row was rendered outside <SidebarMenu>')
  return value
}

/** A row the reader can open and close: it has children and a chevron to do it with. */
export const rowHasDisclosure = (row: SidebarMenuRow): boolean => {
  if (!row.children || !row.expansion) return false
  if (row.expansion.mode === 'toggle') return true
  return row.expansion.mode === 'controlled' && row.expansion.onToggle !== undefined
}

/**
 * A row with a picture or a mark keeps its chevron at the row's end; a row
 * without one keeps it first, where its label would otherwise start.
 */
export const rowHasStartDisclosure = (row: SidebarMenuRow): boolean =>
  rowHasDisclosure(row) && row.leading === undefined

export type SidebarMenuListShape = {
  /** Rows draw a picture or a mark before their label. */
  leading: boolean
  /** 0 is a group's own rows. */
  level: number
  /** Rows keep room for a chevron, whether or not each has one. */
  slot: boolean
}

/**
 * The room a list keeps before its labels, decided by the list and not the
 * row. A section's own rows always keep the chevron's room, as the Channels
 * menu does; nested rows keep it only when one of them can be opened, so a
 * project's channels and an agent's conversations do not lose width to a
 * chevron none of them has. Where rows carry a mark, a row with nothing under
 * it draws its mark in that room, centred where a sibling's chevron stands:
 * marks and chevrons make one column, and no row starts after an empty one.
 */
export const listShape = (
  items: readonly SidebarMenuItem[],
  { level, sectioned }: { level: number; sectioned: boolean },
): SidebarMenuListShape => {
  const rows = items.filter((item): item is SidebarMenuRow => item.kind === 'row')
  return {
    leading: rows.some((row) => row.leading !== undefined),
    level,
    slot: (level === 0 && sectioned) || rows.some(rowHasStartDisclosure),
  }
}
