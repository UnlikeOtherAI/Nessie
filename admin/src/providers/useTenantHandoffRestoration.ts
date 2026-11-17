import { useCallback, useMemo, useState } from 'react'
import type { AuthSessionApi, ExternalLoginInput, SessionPayload } from '@nessie/client-core'

import { isLanguage } from '../i18n/languages'
import { writePendingLanguage } from '../i18n/locale-cookie'
import { mintAccountSlot } from '../lib/account-slots'
import { discardOrphanTeamArrival, readIncomingTenantSession } from '../lib/tenant-session-handoff'
import { createIncomingSessionRestoration, type RestoreHost } from './incoming-session-restoration'
import { retireOtherSignInsOf } from './useAccountSessions'

type RestorationInput = Omit<RestoreHost, 'afterSignIn' | 'signIn'> & {
  authApi: Pick<AuthSessionApi, 'listAccounts' | 'login' | 'logout'>
  onSettled: () => void
}

/** Incoming entries share one lifecycle and cannot wake another stored account. */
export const useTenantHandoffRestoration = ({
  ambientRefreshGate, authApi, clearSession, onConsumed, queryClient, sessionMutations, onSettled,
}: RestorationInput) => {
  const [restoration] = useState(() => {
    if (typeof window === 'undefined') return null
    // Before anything reads the address: a code nothing here can exchange is not an entry.
    discardOrphanTeamArrival()
    const incoming = readIncomingTenantSession(window.location?.href)
    return incoming ? createIncomingSessionRestoration(incoming) : null
  })
  /**
   * A sign-in that finishes on this address is one like any other: a slot of
   * its own, and the language chosen before signing in kept staged for the
   * signed-in app to retry when the exchange could not save it.
   */
  const signIn = useCallback(async (input: ExternalLoginInput): Promise<SessionPayload> => {
    const payload = await authApi.login(input, { accountSlot: mintAccountSlot() })
    if (payload.localeWriteFailed && isLanguage(input.locale)) writePendingLanguage(input.locale)
    return payload
  }, [authApi])
  const afterSignIn = useCallback((payload: SessionPayload): void => {
    void retireOtherSignInsOf(authApi, payload)
  }, [authApi])
  const host = useMemo<RestoreHost>(() => ({
    afterSignIn, ambientRefreshGate, clearSession, onConsumed, queryClient, sessionMutations, signIn,
  }), [afterSignIn, ambientRefreshGate, clearSession, onConsumed, queryClient, sessionMutations, signIn])
  const restore = useCallback(
    (): Promise<void> => restoration?.restore(host) ?? Promise.resolve(),
    [host, restoration],
  )
  const retry = useCallback(async (): Promise<void> => {
    await restoration?.retry(host)
    if (!restoration?.isPending()) onSettled()
  }, [host, onSettled, restoration])
  return useMemo(() => restoration ? { kind: restoration.kind, restore, retry, isPending: restoration.isPending,
    canRestoreAutomatically: restoration.canRestoreAutomatically } : undefined,
    [restoration, restore, retry])
}
