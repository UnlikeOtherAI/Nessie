import { useCallback, useState } from 'react'

import { readIncomingTenantSession } from '../lib/tenant-session-handoff'
import { createIncomingSessionRestoration, type RestoreHost } from './incoming-session-restoration'

/** Incoming entries share one lifecycle and cannot wake another stored account. */
export const useTenantHandoffRestoration = ({
  ambientRefreshGate, clearSession, onConsumed, queryClient, sessionMutations,
}: RestoreHost): { restore: () => Promise<void>; isPending: () => boolean } | undefined => {
  const [restoration] = useState(() => {
    const incoming = typeof window === 'undefined' ? null : readIncomingTenantSession(window.location?.href)
    return incoming ? createIncomingSessionRestoration(incoming) : null
  })
  const restore = useCallback((): Promise<void> => {
    return restoration?.restore({ ambientRefreshGate, clearSession, onConsumed, queryClient, sessionMutations })
      ?? Promise.resolve()
  }, [ambientRefreshGate, clearSession, onConsumed, queryClient, restoration, sessionMutations])
  return restoration ? { restore, isPending: restoration.isPending } : undefined
}
