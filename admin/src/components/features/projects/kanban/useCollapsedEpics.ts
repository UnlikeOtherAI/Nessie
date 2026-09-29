import { useCallback, useState } from 'react'

import { getStoredJson, setStoredJson } from '../../../../lib/storage'

/**
 * Which epics a reader folded in a board's List view — a per-device
 * convenience, like the sidebar's `nessie.sidebar.agent-conversations-expanded`
 * (docs/navigation/content-and-drafts.md). Not in the URL: nobody shares a
 * collapse state. Every epic starts expanded; storage is read once per board
 * and written on each toggle, and a store that throws (a private window,
 * blocked site data) leaves the list working, unremembered.
 */
export const collapsedEpicsKey = (boardId: string): string => `nessie.board.${boardId}.collapsed-epics`

/** The ids stored for a board, or none when the store is empty, foreign or unreadable. */
export const readCollapsedEpics = (boardId: string): Set<string> => {
  const stored = getStoredJson(collapsedEpicsKey(boardId))
  return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [])
}

export const writeCollapsedEpics = (boardId: string, collapsed: ReadonlySet<string>): void => {
  setStoredJson(collapsedEpicsKey(boardId), [...collapsed].sort())
}

export type CollapsedEpics = {
  collapsed: ReadonlySet<string>
  toggle: (epicId: string) => void
  /** *Collapse all* / *Expand all*: fold or unfold every one of these epics. */
  setAll: (epicIds: readonly string[], collapse: boolean) => void
}

type Folds = { owner: string | null; ids: ReadonlySet<string> }

const flip = (current: ReadonlySet<string>, epicId: string): Set<string> => {
  const next = new Set(current)
  if (next.has(epicId)) next.delete(epicId)
  else next.add(epicId)
  return next
}

/**
 * While a filter narrows the board every group opens, and the chevrons work
 * for the moment without being remembered; clearing the filter restores what
 * was remembered. `filterKey` names the filter in force, null for none.
 */
export const useCollapsedEpics = (
  boardId: string | null | undefined,
  filterKey: string | null,
): CollapsedEpics => {
  const board = boardId ?? null
  const [remembered, setRemembered] = useState<Folds>(() => ({
    owner: board,
    ids: board ? readCollapsedEpics(board) : new Set(),
  }))
  const [momentary, setMomentary] = useState<Folds>(() => ({ owner: filterKey, ids: new Set() }))
  // Another board is another memory, and another filter starts every group
  // open: both are derived during render, so no frame shows the old folds.
  if (remembered.owner !== board) {
    setRemembered({ owner: board, ids: board ? readCollapsedEpics(board) : new Set() })
  }
  if (momentary.owner !== filterKey) setMomentary({ owner: filterKey, ids: new Set() })
  const filtering = filterKey !== null

  const update = useCallback((change: (current: ReadonlySet<string>) => Set<string>) => {
    if (filtering) {
      setMomentary((current) => ({ ...current, ids: change(current.ids) }))
      return
    }
    setRemembered((current) => {
      const ids = change(current.ids)
      if (current.owner) writeCollapsedEpics(current.owner, ids)
      return { ...current, ids }
    })
  }, [filtering])

  const toggle = useCallback((epicId: string) => update((current) => flip(current, epicId)), [update])
  const setAll = useCallback((epicIds: readonly string[], collapse: boolean) => update((current) => {
    const next = new Set(current)
    for (const id of epicIds) {
      if (collapse) next.add(id)
      else next.delete(id)
    }
    return next
  }), [update])

  return { collapsed: filtering ? momentary.ids : remembered.ids, toggle, setAll }
}
