import type { Dispatch, SetStateAction } from 'react'
import type { MeResponse } from '@nessie/schemas'
import type { AdmissionRecovery, AuthSessionApi, AuthSessionState, BootstrapModeResponse } from '@nessie/client-core'

import { getBaseUrl } from '../lib/api-client'
import { activateTeamContent } from '../lib/team-content-context'
import { isSessionCredentialCurrent, type SessionCredentialSnapshot } from '../lib/imported-session-policy'
import type { AmbientRefreshGateHost } from './ambient-refresh-gate-host'
import type { createSessionQueryBoundary } from './auth-session-query-reset'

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
  const isCurrent = (): boolean => isSessionCredentialCurrent({
    currentImportedToken: importedSessionTokenRef.current, currentToken: tokenRef.current, expected,
  })
  if (!isCurrent()) return
  setSessionState((current) => current === 'authenticated' ? current : 'loading')
  let snapshot: Awaited<ReturnType<AuthSessionApi['fetchSession']>>
  try {
    snapshot = await authApi.fetchSession(expected.token)
  } catch (error) {
    if (!isCurrent()) return
    throw error
  }
  if (!isCurrent()) return
  if (snapshot.kind === 'unauthenticated') {
    if (snapshot.code === 'REFRESH_REAUTH_REQUIRED') {
      await withholdSelectedContext(expected.token)
      if (!isCurrent()) return
    }
    await refreshAccessToken(expected)
    return
  }
  if (snapshot.kind === 'refused') {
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
