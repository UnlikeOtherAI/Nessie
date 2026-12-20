import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { useBlocker, type Blocker, type BlockerFunction } from 'react-router-dom'
import {
  createLeaveGuardRegistry,
  resolveBlockingOwnerId,
  type LeaveGuardRegistry,
} from './leave-guard-registry'

export interface LeaveGuardContextValue {
  registry: LeaveGuardRegistry
  routerBlocker: Blocker
  ownerId: string | null
  proceedGuard: (id: string) => void
  resetGuard: () => void
}

const LeaveGuardContext = createContext<LeaveGuardContextValue | null>(null)

export const useLeaveGuardContext = () => useContext(LeaveGuardContext)

const blockedKeyFor = (blocker: Blocker): string | null => {
  if (blocker.state !== 'blocked') return null
  const { location } = blocker
  return location.key || `${location.pathname}${location.search}${location.hash}`
}

/**
 * Owns the single React Router `useBlocker` registration for the entire app.
 *
 * React Router only allows one `useBlocker` per router — mounting a second one
 * logs `"A router only supports one blocker at a time"` and silently overrides
 * the first, even when the second blocker is inactive. All `useLeaveGuard`
 * consumers register here instead and are arbitrated sequentially so multiple
 * mounted screens (e.g. retained phone layers, Channels + UploadQueue) never
 * collide or stack confirmation dialogs.
 */
export const LeaveGuardProvider = ({ children }: { children: ReactNode }) => {
  const [registry] = useState(createLeaveGuardRegistry)
  const snapshot = useSyncExternalStore(
    registry.subscribe,
    registry.getSnapshot,
    registry.getSnapshot,
  )

  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) =>
      currentLocation.pathname !== nextLocation.pathname && registry.hasActiveGuard(),
    [registry],
  )
  const routerBlocker = useBlocker(shouldBlock)
  const routerBlockerRef = useRef(routerBlocker)
  routerBlockerRef.current = routerBlocker
  const proceededKeyRef = useRef<string | null>(null)

  const blockedKey = blockedKeyFor(routerBlocker)
  const ownerId = resolveBlockingOwnerId(snapshot, blockedKey)

  useEffect(() => {
    if (routerBlocker.state === 'blocked' && blockedKey) {
      if (ownerId === null && proceededKeyRef.current !== blockedKey) {
        proceededKeyRef.current = blockedKey
        routerBlocker.proceed()
      }
    } else {
      proceededKeyRef.current = null
      if (snapshot.approvedForKey !== null) {
        registry.clearApprovals()
      }
    }
  }, [routerBlocker, blockedKey, ownerId, snapshot.approvedForKey, registry])

  const proceedGuard = useCallback(
    (id: string) => {
      const current = routerBlockerRef.current
      const key = blockedKeyFor(current)
      if (current.state !== 'blocked' || !key || proceededKeyRef.current === key) return
      const hasRemaining = registry.approve(id, key)
      if (!hasRemaining) {
        proceededKeyRef.current = key
        current.proceed()
      }
    },
    [registry],
  )

  const resetGuard = useCallback(() => {
    const current = routerBlockerRef.current
    proceededKeyRef.current = null
    registry.clearApprovals()
    if (current.state === 'blocked') {
      current.reset()
    }
  }, [registry])

  const value = useMemo<LeaveGuardContextValue>(
    () => ({
      registry,
      routerBlocker,
      ownerId,
      proceedGuard,
      resetGuard,
    }),
    [registry, routerBlocker, ownerId, proceedGuard, resetGuard],
  )

  return <LeaveGuardContext.Provider value={value}>{children}</LeaveGuardContext.Provider>
}
