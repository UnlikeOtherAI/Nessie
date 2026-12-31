import { readTeamContentContext, type TeamContentContext } from '../lib/team-content-context'
import { whenStackSettled } from './transition-state'

/**
 * A phone can unmount the preceding screen. Remember its selection for Back
 * in this tab only. A new team or session never reads the old selections.
 */
export const createVisitMemory = <T>() => {
  const teams = new WeakMap<TeamContentContext, Map<string, T>>()
  return {
    get: (key: string) => teams.get(readTeamContentContext())?.get(key),
    forget: (key: string) => teams.get(readTeamContentContext())?.delete(key),
    remember: (key: string, value: T) => {
      const team = readTeamContentContext()
      const entries = teams.get(team) ?? new Map<string, T>()
      entries.delete(key)
      entries.set(key, value)
      if (entries.size > 20) entries.delete(entries.keys().next().value as string)
      teams.set(team, entries)
    },
  }
}

/** A row may arrive after the screen does. Restore only when that row appears. */
export const focusOnReturn = (node: HTMLElement | null) => {
  if (!node) return
  // The incoming screen can already have its rows while still hidden.
  // Wait for navigation and its heading focus, and drop an outdated selection.
  let current = true
  const focus = () => {
    if (!current || !node.isConnected || node.closest('[inert], [hidden]')) return
    node.focus({ preventScroll: true })
    node.scrollIntoView({ block: 'nearest' })
  }
  void whenStackSettled().then(() => {
    if (!current) return
    window.requestAnimationFrame(() => {
      if (!current || !node.isConnected) return
      // Even reduced motion can leave visibility hidden for the reveal frame.
      if (window.getComputedStyle(node).visibility === 'hidden') window.requestAnimationFrame(focus)
      else focus()
    })
  })
  return () => { current = false }
}
