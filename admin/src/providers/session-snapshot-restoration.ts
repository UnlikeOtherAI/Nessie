import type { Dispatch, SetStateAction } from 'react'
import type { MeResponse } from '@nessie/schemas'
import type { AdmissionRecovery, AuthSessionApi, AuthSessionState, BootstrapModeResponse } from '@nessie/client-core'

import { accessTokenTiming } from '../lib/access-token-timing'
import { getBaseUrl } from '../lib/api-client'
import { activateTeamContent } from '../lib/team-content-context'
import { isSessionCredentialCurrent, type SessionCredentialSnapshot } from '../lib/imported-session-policy'
import type { AmbientRefreshGateHost } from './ambient-refresh-gate-host'
import type { createSessionQueryBoundary } from './auth-session-query-reset'
import { consumePrefetchedSession } from './startup-session-prefetch'

/** Apply an ordinary startup/resume snapshot only while its credential remains current. */
export const restoreSessionSnapshot = async ({
  admission, ambientRefreshGate, authApi, expected, importedSessionTokenRef, meRef,
  refreshAccessToken, sessionQueryBoundary, setBootstrapState, setMe, setSessionState,
  tokenRef, withholdSelectedContext,
}: {
  admission: AdmissionRecovery
  ambientRefreshGate: AmbientRefreshGateHost
  authApi: AuthSessionApi
  expected: SessionCredentialSnapshot
  importedSessionTokenRef: { current: string | null }
  meRef: { current: MeResponse | null }
  refreshAccessToken: (expected: SessionCredentialSnapshot) => Promise<string | null>
  sessionQueryBoundary: ReturnType<typeof createSessionQueryBoundary>
  setBootstrapState: Dispatch<SetStateAction<BootstrapModeResponse | null>>
  setMe: Dispatch<SetStateAction<MeResponse | null>>
  setSessionState: Dispatch<SetStateAction<AuthSessionState>>
  tokenRef: { current: string | null }
  withholdSelectedContext: (expectedToken: string | null) => Promise<void>
}): Promise<void> => {
  if (ambientRefreshGate.isBlocked()) return
  const isCurrent = (): boolean => !ambientRefreshGate.isBlocked() && isSessionCredentialCurrent({
    currentImportedToken: importedSessionTokenRef.current, currentToken: tokenRef.current, expected,
  })
  if (!isCurrent()) return
  // The bearer's own `exp` already answers a `/me` sent with it, so the
  // doomed read is not sent: an expired bearer, or a renewable one inside the
  // renewal leeway, is renewed first (an imported one, which cannot renew,
  // ends there). Expiry is not a refusal — nothing was refused, so nothing is
  // withheld and no read snapshot is retired, and a startup painting from its
  // session snapshot stays painted while data requests wait on this one
  // renewal. Its answer admits or ends the session: a definitive 401 clears it
  // through the coordinator, a transient failure throws into the retry ladder.
  const timing = expected.token ? accessTokenTiming(expected.token) : 'unknown'
  if (timing === 'expired' || (timing === 'due' && expected.mode === 'renewable')) {
    await refreshAccessToken(expected)
    return
  }
  // A startup painting from its snapshot stays `authenticated` while the
  // server re-reads it; anything else waits.
  setSessionState((current) => current === 'authenticated' ? current : 'loading')
  let snapshot: Awaited<ReturnType<AuthSessionApi['fetchSession']>>
  try {
    snapshot = await (consumePrefetchedSession(expected.token) ?? authApi.fetchSession(expected.token))
  } catch (error) {
    if (!isCurrent()) return
    throw error
  }
  if (!isCurrent()) return
  if (snapshot.kind === 'unauthenticated') {
    await withholdSelectedContext(expected.token)
    if (!isCurrent()) return
    const renewed = await refreshAccessToken(expected)
    // A repeated signed-out restore may reuse a completed renewal refusal.
    // It has already cleared the session, so no second clear callback will
    // undo the loading state set above. Settle only this unchanged, empty scope.
    if (!renewed && isCurrent() && tokenRef.current === null && meRef.current === null) {
      setSessionState('unauthenticated')
    }
    return
  }
  if (snapshot.kind === 'refused') {
    // Whatever was painted from storage is withdrawn before recovery decides.
    await withholdSelectedContext(expected.token)
    if (!isCurrent()) return
    await admission.refused({ code: snapshot.code, token: expected.token })
    return
  }
  if (snapshot.kind === 'bootstrap') {
    await sessionQueryBoundary.clear()
    if (!isCurrent()) return
    setBootstrapState(snapshot.bootstrap)
    meRef.current = null
    setMe(null)
    setSessionState('bootstrap')
    return
  }
  await sessionQueryBoundary.beforeApply(snapshot)
  if (!isCurrent()) return
  activateTeamContent({
    apiOrigin: getBaseUrl() || window.location.origin, userId: snapshot.me.user.id,
    organizationId: snapshot.me.context.organizationId, teamId: snapshot.me.context.teamId,
  })
  setBootstrapState(null)
  meRef.current = snapshot.me
  setMe(snapshot.me)
  setSessionState('authenticated')
}
