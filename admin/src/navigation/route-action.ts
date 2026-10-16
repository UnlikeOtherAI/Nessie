import type { NavigateFunction, NavigateOptions, To } from 'react-router-dom'
import { isCurrentTeamContent, readTeamContentContext } from '../lib/team-content-context'
import { isStackTransitioning, whenStackSettled } from './transition-state'

/** Person-requested route changes; replacement retains explicit state and relative semantics. */
export type RouteOpener = (to: To, options?: NavigateOptions) => void | Promise<void>
export type RouteDispatcher = (to: To, options?: NavigateOptions, route?: NavigateFunction) => void | Promise<void>
type RouteState = { location: { key: string }; navigate: NavigateFunction }

/** Dispatch lifetime is separate from the existing ledger observing committed transitions. */
export const createRouteOpener = (read: () => RouteState, lifecycle = {
  transitioning: isStackTransitioning, settled: whenStackSettled,
  context: readTeamContentContext, current: isCurrentTeamContent,
}): RouteDispatcher => {
  let sequence = 0
  return (to, options, route) => {
    const request = ++sequence
    const { location } = read()
    const context = lifecycle.context()
    const apply = () => {
      if (request !== sequence || !lifecycle.current(context) || read().location.key !== location.key) return
      // Push preserves cross-section origin in the existing ledger. Replace
      // revises that entry, including query state, without another Back stop.
      return (route ?? read().navigate)(to, options)
    }
    if (lifecycle.transitioning()) return lifecycle.settled().then(apply)
    return apply()
  }
}
