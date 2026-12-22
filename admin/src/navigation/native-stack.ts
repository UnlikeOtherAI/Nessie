// The native stack handoff: an installed shell that advertises `nativeStack`
// draws every screen in a system navigation controller, and a web screen is
// one more screen in it. The shell owns the motion between two screens, so the
// page never slides its own layers there. Instead it holds the outgoing layer
// on screen, tells the shell which layer follows, and swaps only when the
// shell says it has taken its picture of the outgoing one.
//
// An iPhone has one such stack. An iPad draws the section's list in a column
// of its own and keeps this stack for the detail beside it: the page stays in
// its two-column layout there, with its own list column out of sight.
//
// Rulebook: docs/navigation/native-shell.md → "Native stack".

import { useCallback, useContext, useEffect, useSyncExternalStore } from 'react'
import { UNSAFE_LocationContext } from 'react-router-dom'
import {
  nativeClientsSections, nativeStackForm, subscribeNativeShellInfo, type NativeStackScope,
} from '../lib/native-shell'
import { matchSurface } from './surfaces'
import { isNativeClientsRoute } from './native-clients-routes'

export type NativeStackChange = {
  direction: 'back' | 'forward'
  from: string
  to: string
}

type NativeStackWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieStackCommit?: (id: number) => void
}

/** The page stops waiting for the shell after this long and swaps by itself. */
export const NATIVE_STACK_COMMIT_TIMEOUT_MS = 320

let nextChangeId = 0
const waiting = new Map<number, () => void>()

const post = (message: Record<string, unknown>): void => {
  if (typeof window === 'undefined') return
  ;(window as NativeStackWindow).ReactNativeWebView?.postMessage(JSON.stringify(message))
}

const commit = (id: number): void => {
  const run = waiting.get(id)
  if (!run) return
  waiting.delete(id)
  run()
}

const installCommit = (): void => {
  if (typeof window === 'undefined') return
  const target = window as NativeStackWindow
  if (!target.__nessieStackCommit) target.__nessieStackCommit = commit
}

/**
 * Announce a layer change and wait for the shell before `swap` runs. `swap`
 * runs exactly once: on the shell's commit, on the timeout, or never if the
 * returned cancel is called first (a newer change superseded this one).
 */
export const requestNativeStackChange = (change: NativeStackChange, swap: () => void): (() => void) => {
  installCommit()
  nextChangeId += 1
  const id = nextChangeId
  let timer: ReturnType<typeof setTimeout> | undefined
  const settle = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    waiting.delete(id)
  }
  waiting.set(id, () => {
    settle()
    swap()
    announceNativeStackPainted({ id })
  })
  timer = setTimeout(() => commit(id), NATIVE_STACK_COMMIT_TIMEOUT_MS)
  post({ type: 'nessie:stack-change', id, ...change })
  return settle
}

/** Two frames: the first lets the swapped layer reach the compositor. */
export const announceNativeStackPainted = (detail: { id: number } | { key: string }): void => {
  const send = (): void => post({ type: 'nessie:stack-painted', ...detail })
  if (typeof requestAnimationFrame !== 'function') { send(); return }
  requestAnimationFrame(() => requestAnimationFrame(send))
}

/** Which layer the page stands on, and whether an edge swipe may leave it. */
export const publishNativeStackState = (state: { layerKey: string; swipeBack: boolean }): void => {
  post({ type: 'nessie:stack-state', ...state })
}

export const isClientsStackRoute = (pathname: string, sections = nativeClientsSections()): boolean =>
  matchSurface(pathname)?.surface.section === 'comms' || isNativeClientsRoute(pathname, sections)

/**
 * Which of the sections a regular build hands over this address belongs
 * to. Every Dev page is in Dev's stack, the ones the page draws included, so
 * going from a native screen to the page's failing CI is one more push.
 */
export const nativeStackScopeOf = (
  pathname: string, clientsSections = nativeClientsSections(),
): NativeStackScope | false => {
  if (isClientsStackRoute(pathname, clientsSections)) return 'clients'
  const section = matchSurface(pathname)?.surface.section
  if (section === 'projects' || section === 'knowledge'
    || pathname === '/search' || pathname === '/news' || pathname === '/feedback') return 'projects'
  if (section === 'finance' || pathname === '/admin/finance') return 'finance'
  if (section === 'admin') return 'admin'
  return section === 'dev' ? 'dev' : false
}

export const useNativeStackForm = (): ReturnType<typeof nativeStackForm> => {
  const pathname = useContext(UNSAFE_LocationContext)?.location.pathname
  const snapshot = useCallback(
    () => nativeStackForm(undefined, pathname ? nativeStackScopeOf(pathname) : false), [pathname],
  )
  return useSyncExternalStore(subscribeNativeShellInfo, snapshot, () => null)
}

/** True while the installed shell presents this page's screens in its own stack. */
export const useNativeStack = (): boolean => useNativeStackForm() !== null

/** True on an iPad whose shell draws the list column and the detail stack itself. */
export const useNativePadStack = (): boolean => useNativeStackForm() === 'pad'

/** The installed shell draws the contextual list beside the detail. */
export const useNativeSplitStack = (): boolean => {
  const form = useNativeStackForm()
  return form === 'pad' || form === 'phone-split'
}

/**
 * Whether the section the page stands in has a list of its own, and which
 * section that is. The iPad's list column shows it, or returns to the sections
 * when there is none (Documents, whose first column is its own browser).
 * `undefined` is every other shell: nothing is published.
 */
export const useNativeStackList = (section: string | null | undefined): void => {
  useEffect(() => {
    if (section === undefined) return undefined
    const publish = (): void => post({ type: 'nessie:stack-list', section })
    publish()
    // A shell that mounted its stack after the page did asks for everything again.
    window.addEventListener('nessie:native-chat-ready', publish)
    return () => window.removeEventListener('nessie:native-chat-ready', publish)
  }, [section])
}

// Test-only: forget every change the page is still holding.
export const __resetNativeStack = (): void => {
  waiting.clear()
  nextChangeId = 0
}
