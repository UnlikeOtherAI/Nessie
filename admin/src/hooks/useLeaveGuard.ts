import { useEffect, useId, useLayoutEffect, useMemo } from 'react'
import type { Blocker } from 'react-router-dom'
import { useLeaveGuardContext } from '../providers/LeaveGuardProvider'
import { IDLE_BLOCKER } from '../providers/leave-guard-registry'

/**
 * Asks before the reader walks away from work that is still in flight.
 *
 * Two exits, guarded together:
 *
 * - **The browser's own** — reload, back, closing the tab — through
 *   `beforeunload`, which is registered *only* while `active` is true and torn
 *   down the moment it is not. A handler left behind would put the browser's
 *   confirmation in front of ordinary navigation forever.
 * - **In-app navigation**, coordinated through `LeaveGuardProvider`'s single
 *   data-router `useBlocker` so multiple mounted consumers never collide. Only
 *   a change of path blocks; a search-param change (the same screen
 *   re-filtering itself) does not.
 *
 * The caller renders the confirmation for a `blocked` blocker and decides what
 * `proceed()` and `reset()` mean. When the work finishes while the reader is
 * still deciding, the block resolves itself — there is nothing left to warn
 * about.
 */
export const useLeaveGuard = (active: boolean): Blocker => {
  const id = useId()
  const context = useLeaveGuardContext()
  const registry = context?.registry

  useEffect(() => {
    if (!active) {
      return
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      // Legacy browsers ignore preventDefault and read this instead. The string
      // is never shown: browsers render their own wording.
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [active])

  useLayoutEffect(() => {
    registry?.setGuard(id, active)
  }, [registry, id, active])

  useLayoutEffect(() => {
    return () => {
      registry?.removeGuard(id)
    }
  }, [registry, id])

  const isOwner = Boolean(
    context && context.routerBlocker.state === 'blocked' && context.ownerId === id,
  )
  const blockedLocation = isOwner && context?.routerBlocker.state === 'blocked'
    ? context.routerBlocker.location
    : undefined
  const proceedGuard = context?.proceedGuard
  const resetGuard = context?.resetGuard

  return useMemo<Blocker>(() => {
    if (!isOwner || !blockedLocation || !proceedGuard || !resetGuard) {
      return IDLE_BLOCKER
    }
    return {
      state: 'blocked',
      location: blockedLocation,
      proceed: () => proceedGuard(id),
      reset: () => resetGuard(),
    }
  }, [isOwner, blockedLocation, proceedGuard, resetGuard, id])
}
