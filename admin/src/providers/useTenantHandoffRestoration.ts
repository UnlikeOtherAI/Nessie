import { useCallback, useState } from 'react'
import type { SessionMutationCoordinator } from '@nessie/client-core'

import { readIncomingTenantSession } from '../lib/tenant-session-handoff'
import type { AmbientRefreshGateHost } from './ambient-refresh-gate-host'
import { createIncomingSessionRestoration } from './incoming-session-restoration'

type Input = {
  ambientRefreshGate: AmbientRefreshGateHost
  clearSession: () => Promise<void>
  onConsumed: (path: string) => void | Promise<void>
  sessionMutations: SessionMutationCoordinator
}

/** Incoming entries share one lifecycle and cannot wake another stored account. */
export const useTenantHandoffRestoration = ({
  ambientRefreshGate, clearSession, onConsumed, sessionMutations,
}: Input): { restore: () => Promise<void>; isPending: () => boolean } | undefined => {
  const [restoration] = useState(() => {
    const incoming = typeof window === 'undefined' ? null : readIncomingTenantSession(window.location?.href)
    return incoming ? createIncomingSessionRestoration(incoming) : null
  })
  const restore = useCallback((): Promise<void> => {
    return restoration?.restore({ ambientRefreshGate, clearSession, onConsumed, sessionMutations }) ?? Promise.resolve()
  }, [ambientRefreshGate, clearSession, onConsumed, restoration, sessionMutations])
  return restoration ? { restore, isPending: restoration.isPending } : undefined
}
