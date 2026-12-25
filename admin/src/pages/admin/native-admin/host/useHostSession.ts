import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createAdmissionRecovery, createAuthSessionApi } from '@nessie/client-core'
import type { MeResponse } from '@nessie/schemas'
import { getBaseUrl } from '../../../../lib/api-client'
import type { AuthSessionContextValue } from '../../../../providers/auth-session-context'
import type { AdminHostServices, AdminHostSession } from './contract'
import { useLatest } from './useLatest'

/** Signing in, accounts and the sign-in language belong to native screens, never to an Admin controller. */
const outside = (name: string) => (): Promise<never> =>
  Promise.reject(new Error(`AuthSession.${name} is not available to a hosted Admin screen`))

/**
 * The session the controllers read, supplied from the native one. Nothing here stores or
 * renews a credential: a refused bearer goes to the native session, which owns both.
 */
export function useHostSession(session: AdminHostSession, services: AdminHostServices): AuthSessionContextValue {
  const shell = useLatest(services)
  const { token } = session
  // A renewal answers its caller before the native session publishes the new bearer.
  const live = useRef(token)
  useLayoutEffect(() => { live.current = token }, [token])
  // A saved preference shows at once. The native session's next copy of the record replaces it.
  const [applied, setApplied] = useState<{ over: MeResponse; me: MeResponse } | null>(null)
  const me = applied?.over === session.me ? applied.me : session.me
  const base = useLatest(session.me)
  const current = useLatest(me)

  const refreshAccessToken = useCallback<AuthSessionContextValue['refreshAccessToken']>(async expected => {
    const rejected = expected?.token ?? live.current
    if (rejected !== live.current) return live.current
    const renewed = await shell().renew(rejected)
    if (renewed) live.current = renewed
    return renewed
  }, [shell])

  const applyMeResponse = useCallback(async (next: MeResponse) => {
    setApplied({ over: base(), me: next })
    shell().meChanged(next)
  }, [base, shell])

  const refreshSession = useCallback(async () => {
    const answer = await createAuthSessionApi(getBaseUrl()).fetchSession(live.current)
    if (answer.kind === 'authenticated') await applyMeResponse(answer.me)
    else if (answer.kind === 'refused') shell().sessionRefused(answer.code)
    else if (answer.kind === 'unauthenticated') await refreshAccessToken()
  }, [applyMeResponse, refreshAccessToken, shell])

  const admission = useMemo(() => createAdmissionRecovery({
    current: () => ({ renewable: true, token: live.current }),
    refuse: refusal => shell().sessionRefused(refusal.code),
    renew: () => refreshAccessToken(),
  }), [refreshAccessToken, shell])

  return useMemo<AuthSessionContextValue>(() => ({
    addAccount: outside('addAccount'),
    admission,
    applyMeResponse,
    bootstrap: outside('bootstrap'),
    bootstrapState: null,
    devLogin: outside('devLogin'),
    redeemLoginCode: outside('redeemLoginCode'),
    listSignedInAccounts: outside('listSignedInAccounts'),
    login: outside('login'),
    logout: async () => { await shell().signOut(); return 'signed-out' },
    me,
    readCurrentAccountSlot: () => null,
    readCurrentUserId: () => current().user.id,
    readCurrentToken: () => live.current,
    readCurrentSessionScope: () => session.generation,
    // Null tells a caller that waits for a team to appear that nothing was switched here.
    reconcileSession: async () => { await refreshSession(); return null },
    recoveryExchange: outside('recoveryExchange'),
    refreshAccessToken,
    refreshSession,
    restartSignIn: outside('restartSignIn'),
    setUoaLocale: outside('setUoaLocale'),
    sessionMode: 'renewable',
    sessionState: 'authenticated',
    startupSettled: true,
    signedOutReason: null,
    switchAccount: outside('switchAccount'),
    switchContext: ({ organizationId, projectId, teamId }) =>
      shell().switchTeam({ kind: 'local', organizationId, projectId, teamId }),
    switchUoaTeam: async ({ organizationId, teamId }) => {
      await shell().switchTeam({ kind: 'uoa', organizationId, teamId })
      return { token: live.current, me: current() }
    },
    token,
  }), [admission, applyMeResponse, current, me, refreshAccessToken, refreshSession, session.generation, shell, token])
}
