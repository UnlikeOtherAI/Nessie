// What screen a person is on, as one published fact.
//
// The header is the only thing that knows a screen's title — the registry
// classifies a route but cannot name "Design review" or "Ada Lovelace" — so
// `ScreenHeader` publishes its rendered title here, keyed by the pathname of
// the layer it rendered under. The shell then reads the title for the *live*
// location and turns it into the two things outside the document that name a
// screen: the browser tab (`document.title`) and the native shell's
// `nessie:screen` message (docs/navigation/overview.md §9, plan §4.9/§4.16).
//
// Keying by pathname rather than keeping one "current" title is what makes
// this correct under the navigation stack: retained and seeded layers stay
// mounted with their own `UNSAFE_LocationContext`, so several headers are
// alive at once and each publishes under the route it actually renders.

import { useEffect, useSyncExternalStore } from 'react'
import type { SurfaceSection, SurfaceType } from './page-types'
import { matchSurface, normalizeNavigationPathname } from './surfaces'

export const SCREEN_MESSAGE_TYPE = 'nessie:screen'

// The six fields the native shell reads. `section`, `screenType` and `depth`
// come straight off the surface registry; `title` is the header's rendered
// title and `hasBack` is the one Back resolver's answer for this route. The
// page type is `screenType`, not `type`: `type` is the bridge's own message
// discriminant (`nessie:screen`), and one key cannot be both.
export type ScreenMessage = {
  depth: number
  hasBack: boolean
  path: string
  screenType: SurfaceType | null
  section: SurfaceSection | null
  title: string
}

// `<screen title> · Nessie`. An empty title (a screen whose header has not
// published yet) leaves the product name alone rather than rendering a
// leading separator.
export const screenDocumentTitle = (title: string): string => {
  const trimmed = title.trim()
  return trimmed ? `${trimmed} · Nessie` : 'Nessie'
}

export const describeScreen = (
  pathname: string,
  title: string,
  hasBack: boolean,
): ScreenMessage => {
  const matched = matchSurface(pathname)
  return {
    depth: matched?.surface.depth ?? 0,
    hasBack,
    path: normalizeNavigationPathname(pathname),
    screenType: matched?.surface.type ?? null,
    section: matched?.surface.section ?? null,
    title: title.trim(),
  }
}

// Field-by-field, so a re-render that changes nothing posts nothing and any
// settled change of any field posts once.
export const sameScreen = (left: ScreenMessage | null, right: ScreenMessage): boolean =>
  left !== null
  && left.depth === right.depth
  && left.hasBack === right.hasBack
  && left.path === right.path
  && left.screenType === right.screenType
  && left.section === right.section
  && left.title === right.title

// The two things outside the document that name a screen, applied together
// so the browser tab and the native chrome can never disagree. `post` is the
// native bridge's poster, or null off the native shell.
export const applyScreen = (
  screen: ScreenMessage,
  post: ((payload: string) => void) | null,
): void => {
  document.title = screenDocumentTitle(screen.title)
  post?.(JSON.stringify({ ...screen, type: SCREEN_MESSAGE_TYPE }))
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

// Session retirement clears the module registry before replacement content renders.
export const resetScreenTitles = (): void => {
  titles.clear()
  notify()
}
