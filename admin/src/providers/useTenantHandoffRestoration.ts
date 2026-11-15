import { useCallback, useMemo, useState } from 'react'

import { readIncomingTenantSession } from '../lib/tenant-session-handoff'
import { createIncomingSessionRestoration, type RestoreHost } from './incoming-session-restoration'

/** Incoming entries share one lifecycle and cannot wake another stored account. */
export const useTenantHandoffRestoration = ({
  ambientRefreshGate, clearSession, onConsumed, queryClient, sessionMutations, onSettled,
}: RestoreHost & { onSettled: () => void }) => {
  const [restoration] = useState(() => {
    const incoming = typeof window === 'undefined' ? null : readIncomingTenantSession(window.location?.href)
    return incoming ? createIncomingSessionRestoration(incoming) : null
  })
  const restore = useCallback((): Promise<void> => {
    return restoration?.restore({ ambientRefreshGate, clearSession, onConsumed, queryClient, sessionMutations })
      ?? Promise.resolve()
  }, [ambientRefreshGate, clearSession, onConsumed, queryClient, restoration, sessionMutations])
  const retry = useCallback(async (): Promise<void> => {
    await restoration?.retry({ ambientRefreshGate, clearSession, onConsumed, queryClient, sessionMutations })
    if (!restoration?.isPending()) onSettled()
  }, [ambientRefreshGate, clearSession, onConsumed, onSettled, queryClient, restoration, sessionMutations])
  return useMemo(() => restoration ? { restore, retry, isPending: restoration.isPending,
    canRestoreAutomatically: restoration.canRestoreAutomatically } : undefined,
    [restoration, restore, retry])
}
