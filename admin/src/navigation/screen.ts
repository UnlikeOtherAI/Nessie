// What screen a person is on, as one published fact.
//
// The header is the only thing that knows a screen's title — the registry
// classifies a route but cannot name "Design review" or "Ada Lovelace" — so
// `ScreenHeader` publishes its rendered title here, keyed by the pathname of
// the layer it rendered under. The shell then reads the title for the *live*
// location and names the browser tab with it (`document.title`,
// docs/navigation/overview.md §9).
//
// Keying by pathname rather than keeping one "current" title is what makes
// this correct under the navigation stack: retained and seeded layers stay
// mounted with their own `UNSAFE_LocationContext`, so several headers are
// alive at once and each publishes under the route it actually renders.

import { useEffect, useSyncExternalStore } from 'react'
import { normalizeNavigationPathname } from './surfaces'

// `<screen title> · Nessie`. An empty title (a screen whose header has not
// published yet) leaves the product name alone rather than rendering a
// leading separator.
export const screenDocumentTitle = (title: string): string => {
  const trimmed = title.trim()
  return trimmed ? `${trimmed} · Nessie` : 'Nessie'
}

type TitleEntry = { count: number; title: string }

const titles = new Map<string, TitleEntry[]>()
const listeners = new Set<() => void>()
let revision = 0

const notify = (): void => {
  revision += 1
  for (const listener of listeners) listener()
}

const topTitle = (entries: TitleEntry[] | undefined): string =>
  entries && entries.length > 0 ? entries[entries.length - 1]!.title : ''

export const publishScreenTitle = (pathname: string, title: string): void => {
  const key = normalizeNavigationPathname(pathname)
  const entries = titles.get(key)
  if (entries && entries.length > 0 && entries[entries.length - 1]!.title === title) {
    entries[entries.length - 1]!.count += 1
    return
  }
  titles.set(key, entries ? [...entries, { count: 1, title }] : [{ count: 1, title }])
  notify()
}

// Only the publisher that still owns an entry retires it: two headers can
// briefly overlap on one path while a screen re-renders, and the leaving one
// must not delete the arriving one's title even when both publish the same text.
export const retireScreenTitle = (pathname: string, title: string): void => {
  const key = normalizeNavigationPathname(pathname)
  const entries = titles.get(key)
  if (!entries || entries.length === 0) return
  let index = -1
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (entries[i]!.title === title) {
      index = i
      break
    }
  }
  if (index === -1) return
  const before = topTitle(entries)
  if (entries[index]!.count > 1) {
    entries[index]!.count -= 1
    return
  }
  const next = entries.filter((_, i) => i !== index)
  if (next.length === 0) titles.delete(key)
  else titles.set(key, next)
  if (topTitle(next) !== before) notify()
}

// A screen names itself for as long as it is on screen. `ScreenHeader` is the
// usual publisher; a screen whose only face is a dialog (the News route on a
// wide layout) has no header to render, so it publishes through this same hook
// rather than leaving the tab reading a bare product name.
export const usePublishScreenTitle = (pathname: string, title: string, active = true): void => {
  useEffect(() => {
    if (!active) return undefined
    publishScreenTitle(pathname, title)
    return () => { retireScreenTitle(pathname, title) }
  }, [active, pathname, title])
}

export const screenTitleFor = (pathname: string): string =>
  topTitle(titles.get(normalizeNavigationPathname(pathname)))

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const snapshot = (): number => revision

export const useScreenTitle = (pathname: string): string => {
  useSyncExternalStore(subscribe, snapshot, snapshot)
  return screenTitleFor(pathname)
}

/** The browser tab follows the title of the screen a person stands on. */
export const useScreenDocumentTitle = (pathname: string): void => {
  const title = screenDocumentTitle(useScreenTitle(pathname))
  useEffect(() => {
    if (document.title !== title) document.title = title
  }, [title])
}

// Session retirement clears the module registry before replacement content renders.
export const resetScreenTitles = (): void => {
  titles.clear()
  notify()
}
