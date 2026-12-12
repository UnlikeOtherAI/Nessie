import { useCallback, type Dispatch, type SetStateAction } from 'react'
import type { SessionMutationCoordinator } from '@nessie/client-core'
import type { AmbientRefreshGateHost } from './ambient-refresh-gate-host'

/** An explicit sign-in can retire an unanswered ambient restore, never an incoming handoff. */
export const useInteractiveSignIn = ({
  ambientRefreshGate, clearSession, incomingEntry, onStartupSettled,
  sessionMutations, setCoordinatorGeneration, startupSettled,
}: {
  ambientRefreshGate: AmbientRefreshGateHost
  clearSession: () => Promise<void>
  incomingEntry?: { isPending: () => boolean }
  onStartupSettled: () => void
  sessionMutations: SessionMutationCoordinator
  setCoordinatorGeneration: Dispatch<SetStateAction<number>>
  startupSettled: boolean
}) => useCallback(async (): Promise<void> => {
  if (startupSettled || incomingEntry?.isPending()) return
  // Fence before clearing: a late read or cookie rotation cannot re-admit the old session.
  // Keep its remote account intact; the explicit login gets a new cookie slot.
  ambientRefreshGate.onTerminalStart()
  void sessionMutations.invalidate().catch(() => undefined)
  await clearSession()
  setCoordinatorGeneration(generation => generation + 1)
  onStartupSettled()
}, [ambientRefreshGate, clearSession, incomingEntry, onStartupSettled,
  sessionMutations, setCoordinatorGeneration, startupSettled])
