import type { Blocker } from 'react-router-dom'

export const IDLE_BLOCKER: Blocker = {
  state: 'unblocked',
  reset: undefined,
  proceed: undefined,
  location: undefined,
}

export interface LeaveGuardSnapshot {
  readonly activeIds: readonly string[]
  readonly approvedForKey: string | null
  readonly approvedIds: ReadonlySet<string>
}

export interface LeaveGuardRegistry {
  setGuard: (id: string, active: boolean) => void
  removeGuard: (id: string) => void
  hasActiveGuard: () => boolean
  /**
   * Records that `id` approved leaving for `blockedKey`.
   * Returns `true` when at least one other active guard still needs to confirm,
   * or `false` when the router can proceed immediately.
   */
  approve: (id: string, blockedKey: string) => boolean
  clearApprovals: () => void
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => LeaveGuardSnapshot
}

const EMPTY_APPROVED: ReadonlySet<string> = new Set()

export const resolveBlockingOwnerId = (
  snapshot: LeaveGuardSnapshot,
  blockedKey: string | null,
): string | null => {
  if (!blockedKey) return null
  const approved = snapshot.approvedForKey === blockedKey ? snapshot.approvedIds : EMPTY_APPROVED
  for (const id of snapshot.activeIds) {
    if (!approved.has(id)) return id
  }
  return null
}

export const createLeaveGuardRegistry = (): LeaveGuardRegistry => {
  const guards = new Map<string, boolean>()
  const listeners = new Set<() => void>()
  let approvedForKey: string | null = null
  let approvedIds = new Set<string>()
  let snapshot: LeaveGuardSnapshot = {
    activeIds: [],
    approvedForKey: null,
    approvedIds: EMPTY_APPROVED,
  }

  const buildActiveIds = (): string[] => {
    const active: string[] = []
    for (const [id, isActive] of guards) {
      if (isActive) active.push(id)
    }
    return active
  }

  const emit = () => {
    snapshot = {
      activeIds: buildActiveIds(),
      approvedForKey,
      approvedIds: approvedIds.size > 0 ? new Set(approvedIds) : EMPTY_APPROVED,
    }
    for (const listener of listeners) {
      listener()
    }
  }

  const hasActiveGuard = (): boolean => {
    for (const isActive of guards.values()) {
      if (isActive) return true
    }
    return false
  }

  const setGuard = (id: string, active: boolean) => {
    if (guards.get(id) === active) return
    guards.set(id, active)
    if (!active) {
      approvedIds.delete(id)
    }
    emit()
  }

  const removeGuard = (id: string) => {
    if (!guards.has(id)) return
    guards.delete(id)
    approvedIds.delete(id)
    emit()
  }

  const approve = (id: string, blockedKey: string): boolean => {
    if (approvedForKey !== blockedKey) {
      approvedForKey = blockedKey
      approvedIds = new Set()
    }
    approvedIds.add(id)
    emit()
    return resolveBlockingOwnerId(snapshot, blockedKey) !== null
  }

  const clearApprovals = () => {
    if (approvedForKey === null && approvedIds.size === 0) return
    approvedForKey = null
    approvedIds = new Set()
    emit()
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const getSnapshot = () => snapshot

  return {
    setGuard,
    removeGuard,
    hasActiveGuard,
    approve,
    clearApprovals,
    subscribe,
    getSnapshot,
  }
}
