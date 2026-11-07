import { useSyncExternalStore } from 'react'

/**
 * Whether this tab is hearing the computers live: the shell's activity socket
 * is connected, so a coding session's change (`executor.session.changed`)
 * reaches the page the moment its computer reports it. Lists that would
 * otherwise re-read on a short clock slow down to a fallback while it is true,
 * and speed back up the moment the socket drops.
 *
 * One flag for the tab, as the socket is one per tab; the shell's executor
 * subscription is its only writer.
 */
let live = false
const listeners = new Set<() => void>()

export const setExecutorLiveUpdates = (next: boolean): void => {
  if (next === live) return
  live = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const useExecutorLiveUpdates = (): boolean => useSyncExternalStore(subscribe, () => live, () => false)
