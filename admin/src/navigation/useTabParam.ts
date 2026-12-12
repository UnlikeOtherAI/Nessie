import { useCallback, useMemo, useRef } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'

// One state model for every in-page tab strip (docs/navigation/overview.md §1, "Tab
// hosts"). A tab is never a history entry, but it is part of what the screen
// currently shows, so it lives in a URL search param written with `replace`:
// `?tab=files` is linkable and survives a refresh, and browser Back leaves the
// host instead of walking its sections. No page keeps a tab in `useState`.
//
// An unknown or absent value reads as `fallback`, so a hand-typed param, a
// stale link and a strip whose items depend on data (an owner-only "Edit" tab,
// a scrum-only "Backlog") all degrade to the tab the host opens on rather than
// rendering nothing. Selecting the fallback deletes the param instead of
// spelling out the default, which keeps the common URL clean and makes the
// param mean "not the default".
//
// `fallback` is also the seam for a remembered preference: a host that stores
// its last choice (the knowledge view-mode cookie, the apps filter, the agents
// scope ledger) passes the stored value as the fallback and writes its store
// alongside `select`, so the URL wins when it carries a tab and the preference
// decides when it does not.
//
// The third element is what the address itself names — the raw param, or
// null when it names none. Degrading to the fallback is right for a section
// strip; a strip whose value is the *target of a write* reads the named value
// instead, so a value it does not offer can be shown as an error rather than
// quietly replaced.

type UpdateSearch = (edit: (params: URLSearchParams) => void) => void

type TabParamOptions = {
  /**
   * Params that belong to one tab rather than to the page — a list's search,
   * its filters, its selection, its page. They leave in the same replace when
   * the tab changes, so one tab's `?search=` never narrows the next tab's list.
   */
  clears?: readonly string[]
}

export const useTabParam = <T extends string>(
  name: string,
  tabs: readonly T[],
  fallback: T,
  { clears }: TabParamOptions = {},
): [T, (next: T) => void, string | null, UpdateSearch] => {
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const raw = searchParams.get(name)
  const active = useMemo(
    () => (tabs.some((tab) => tab === raw) ? (raw as T) : fallback),
    [fallback, raw, tabs],
  )
  // React Router's functional search setter reads that render's snapshot. Compose
  // edits from this screen until a new location commits, then use the new URL.
  const pending = useRef<{ key: string; params: URLSearchParams } | null>(null)
  const { key, state } = location
  const updateSearch = useCallback<UpdateSearch>((edit) => {
    const current = pending.current
    const params = new URLSearchParams(current?.key === key ? current.params : searchParams)
    edit(params)
    pending.current = { key, params }
    setSearchParams(params, { replace: true, state })
  }, [key, searchParams, setSearchParams, state])

  const select = useCallback(
    (next: T) => updateSearch((params) => {
      const currentRaw = params.get(name)
      const previous = tabs.some((tab) => tab === currentRaw) ? currentRaw : fallback
      if (clears && previous !== next) for (const owned of clears) params.delete(owned)
      if (next === fallback || !tabs.some((tab) => tab === next)) params.delete(name)
      else params.set(name, next)
    }),
    [clears, fallback, name, tabs, updateSearch],
  )

  // Tab-scoped controls use the same updater so they can run before selection renders.
  return [active, select, raw, updateSearch]
}
