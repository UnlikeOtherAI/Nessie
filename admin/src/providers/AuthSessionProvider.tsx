import { AuthSessionContext, type AuthSessionContextValue } from './auth-session-context'
export { useAuthSession, useOptionalAuthSession } from './auth-session-context'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import type { MeResponse } from '@nessie/schemas'
import {
  createSessionMutationCoordinator,
  type AuthSessionState,
  type BootstrapModeResponse,
  type LoginInput,
  type SessionPayload,
} from '@nessie/client-core'
import { useQueryClient } from '@tanstack/react-query'
import {
  clearStoredToken,
  storeAccountSlot,
  storeToken,
  type StoredTokenMode,
} from '../lib/storage'
import { getBaseUrl } from '../lib/api-client'
import { setActiveWebPushUser } from '../lib/web-push'
import { retireTeamContent } from '../lib/team-content-context'
import { activateSessionTeamContent } from './session-team-content'
import { resetScreenBars } from '../navigation/screen-bar'
import { resetScreenTitles } from '../navigation/screen'
import { clearBlobCache } from '../lib/blob-cache'
import { sessionEntitlementKey } from './auth-session-query-reset'
import { retireSessionReadSnapshot } from './read-cache-policy'
import { clearPendingLanguage, readPendingLanguage } from '../i18n/locale-cookie'
import i18n from '../i18n/i18n'
import {
  clearSessionIfCurrent,
  createImportedSessionApplyTracker,
  resolveSessionRefreshAction,
  type SessionCredentialSnapshot,
} from '../lib/imported-session-policy'
import { createAmbientRefreshGateHost } from './ambient-refresh-gate-host'
import {
  createSessionQueryBoundary,
  createLiveMeResponseApplier,
  clearPrivateSessionQueries,
} from './auth-session-query-reset'
import { activateStartupSession, readStartupSession } from './session-startup'
import { forgetSessionSnapshot } from '../lib/session-snapshot-storage'
import { useSessionSnapshotPersistence } from './useSessionSnapshotPersistence'
import { useAccessTokenRenewal } from './useAccessTokenRenewal'
import { useAdmissionRecovery } from './useAdmissionRecovery'
import { useAccountSessions } from './useAccountSessions'
import { useSessionLogout } from './useSessionLogout'
import { useSessionRestoration } from './useSessionRestoration'
import { useInteractiveSignIn } from './useInteractiveSignIn'
import { restoreSessionSnapshot } from './session-snapshot-restoration'
import { useTenantHandoffRestoration } from './useTenantHandoffRestoration'
import { useTeamSessionRecovery } from './useTeamSessionRecovery'
import { useCrossTabSessionRecovery } from './useCrossTabSessionRecovery'
import { authKeys } from '../facades/auth/keys'
import { seedShellBoot } from '../facades/auth/shell-boot'
import { createShellBootSessionApi, prepareShellBootSession } from './shell-boot-session-api'

export const AuthSessionProvider = ({ children, onHandoffConsumed = () => undefined }: PropsWithChildren<{
  onHandoffConsumed?: (path: string) => void | Promise<void>
}>) => {
  const queryClient = useQueryClient()
  const seededBoot = useRef<MeResponse | null>(null)
  // Decided once, before the first render: a mount behind the terminal fence
  // starts signed out instead of waiting on a restore the fence refuses, and
  // a return visit with a fresh bearer paints from its session snapshot.
  const [startup] = useState(() => activateStartupSession(readStartupSession()))
  const [sessionState, setSessionState] = useState<AuthSessionState>(startup.sessionState)
  const [startupSettled, setStartupSettled] = useState(startup.sessionState === 'unauthenticated')
  const settleStartup = useCallback(() => setStartupSettled(true), [])
  const [signedOutReason, setSignedOutReason] = useState(startup.signedOutReason)
  const [token, setToken] = useState<string | null>(startup.token)
  // Every cookie-bearing auth call reads it at call time, so a switch applied
  // by the coordinator is what the very next refresh renews.
  const accountSlotRef = useRef<string | null>(startup.accountSlot)
  const { api: authApi, staging: bootStaging } = useMemo(
    () => createShellBootSessionApi(() => accountSlotRef.current), [],
  )
  const prepareSession = useCallback((payload: SessionPayload) =>
    prepareShellBootSession(bootStaging, payload), [bootStaging])
  // Restoration callbacks read the current credential without restarting on token changes.
  const tokenRef = useRef(token)
  tokenRef.current = token
  const importedSessionTokenRef = useRef<string | null>(
    startup.token && startup.mode === 'imported' ? startup.token : null,
  )
  const importedMutationsInFlightRef = useRef(0)
  const importedApplyTracker = useMemo(() => createImportedSessionApplyTracker(), [])
  const sessionMode: StoredTokenMode = token && importedSessionTokenRef.current === token
    ? 'imported'
    : 'renewable'
  const [me, setMe] = useState<MeResponse | null>(startup.me)
  const meRef = useRef(me)
  meRef.current = me
  const [bootstrapState, setBootstrapState] = useState<BootstrapModeResponse | null>(null)

  const resetTenantQueries = useCallback(async (): Promise<void> => {
    retireTeamContent()
    resetScreenBars()
    resetScreenTitles()
    document.title = 'Nessie'
    // Fence pending disk writes before awaiting cancellation of the old session.
    await clearPrivateSessionQueries(queryClient)
    // Authed image bytes were fetched with the session that is ending; the
    // blob cache outlives React state, so it is cleared with the query cache
    // rather than left for the next person signing in on this tab.
    clearBlobCache()
  }, [queryClient])

  const sessionQueryBoundary = useMemo(
    () => createSessionQueryBoundary({
      entitlementKey: (session) => sessionEntitlementKey(getBaseUrl(), session),
      readCurrentMe: () => meRef.current,
      resetTenantQueries,
    }),
    [resetTenantQueries],
  )

  const applySession = useCallback((payload: SessionPayload): void => {
    const boot = bootStaging.read(payload.me)
    if (boot) { seedShellBoot(queryClient, boot); seededBoot.current = payload.me }
    activateSessionTeamContent(payload.me)
    const imported = importedApplyTracker.has(payload.token)
    // A payload names the slot its cookie lives in; one that names none (a
    // a session restoration) leaves the slot where it was.
    if (payload.accountSlot !== undefined) accountSlotRef.current = payload.accountSlot
    storeToken(payload.token, imported ? 'imported' : 'renewable')
    storeAccountSlot(payload.token, accountSlotRef.current)
    tokenRef.current = payload.token
    importedSessionTokenRef.current = imported ? payload.token : null
    meRef.current = payload.me
    setActiveWebPushUser(payload.me.user.id)
    setToken(payload.token)
    setMe(payload.me)
    setBootstrapState(null)
    setSignedOutReason(null)
    setSessionState('authenticated')
  }, [bootStaging, importedApplyTracker, queryClient])

  // Synchronously remove every local bearer/auth reference; safe to call
  // before returning control to a remote finalizer.
  const commitSessionClear = useCallback((): void => {
    setActiveWebPushUser(null)
    tokenRef.current = null
    importedSessionTokenRef.current = null
    meRef.current = null
    setToken(null)
    setMe(null)
    setBootstrapState(null)
    setSessionState('unauthenticated')
    try {
      clearStoredToken()
    } catch {
      // In-memory auth is already gone when browser storage is unavailable.
    }
    // Keep the ended sign-in's slot: a reload retries it and stops there,
    // instead of reading the original cookie as whoever that might be.
    storeAccountSlot(null, accountSlotRef.current)
  }, [])

  // The bearer a fenced startup would not resume leaves storage as well, which
  // is also what tells this device's other tabs.
  useEffect(() => {
    if (startup.signedOutReason) commitSessionClear()
  }, [commitSessionClear, startup])

  const clearSession = useCallback((): Promise<void> => {
    // Start cancelling tenant work, then synchronously remove every local
    // bearer/auth reference before returning control to a remote finalizer.
    const clearingQueries = sessionQueryBoundary.clear().catch(() => undefined)
    commitSessionClear()
    return clearingQueries
  }, [commitSessionClear, sessionQueryBoundary])

  const clearImportedSession = useCallback(async (expectedToken: string): Promise<void> => {
    await clearSessionIfCurrent({
      clearQueries: sessionQueryBoundary.clear,
      commit: commitSessionClear,
      expectedToken,
      readCurrentToken: () => tokenRef.current,
    })
  }, [commitSessionClear, sessionQueryBoundary])

  // Terminal clears and explicit restarts retire the coordinator permanently;
  // a new generation lets later explicit login run without reviving the old one.
  const [coordinatorGeneration, setCoordinatorGeneration] = useState(0)
  // Synchronous ambient gate host, outside React state so it is exact even
  // before a re-render commits. From the terminal-START hook (the moment a
  // logout or foreign fence begins — before its awaited DELETE/revocation)
  // until a successfully APPLIED explicit login/bootstrap/dev login or valid
  // explicit recovery, the public refresh/reconcile facades refuse, so a
  // remount mid-finalization cannot consume an ambient refresh cookie whose
  // logout may still be pending or may have failed. Explicit run/runGuarded
  // mutations are never gated, so a later explicit login still works and its
  // apply reopens the gate synchronously — ahead of React's commit. The gate
  // also persists beside the token store and initializes from that marker,
  // so a full remount (web page, Tauri, mobile WebView) of a terminated-
  // but-not-revoked session starts blocked.
  const ambientRefreshGate = useMemo(() => createAmbientRefreshGateHost(), [])
  // Login, startup restore, every API 401, and team switching share this
  // exact coordinator. Both refresh cookies are single-use, so no other path
  // may mutate the session concurrently or apply an older response afterwards.
  const sessionMutations = useMemo(
    () =>
      createSessionMutationCoordinator({
        applySession,
        beforeApply: async (payload) => {
          await prepareSession(payload)
          await sessionQueryBoundary.beforeApply(payload)
        },
        clearLocal: clearSession,
        clearSession,
        // A foreign session that missed its guarded target must never live on
        // beside the rotated HTTP-only cookie family: revoke that exact family
        // using the foreign payload's own bearer as the proof.
        onForeignSession: async (payload) => {
          await authApi.logout(payload.token, { accountSlot: payload.accountSlot })
        },
        // The ambient gate is set by onTerminalStart, the moment terminate
        // or a foreign fence begins — before any awaited DELETE/revocation —
        // so a remount during that pending work already reads the persisted
        // fence. This post-clear notification only retires the coordinator:
        // bump the generation so a later explicit login/recovery, after
        // React re-renders, builds a fresh one.
        onTerminalStart: ambientRefreshGate.onTerminalStart,
        onTerminal: () => {
          setCoordinatorGeneration((generation) => generation + 1)
        },
        isAmbientRefreshBlocked: ambientRefreshGate.isBlocked,
        refresh: authApi.refresh,
      }),
    // coordinatorGeneration is not read inside the factory; it only re-runs
    // the memo after the previous coordinator went terminal. That is exactly
    // the "unnecessary dependency" exhaustive-deps objects to, and removing it
    // would leave a retired coordinator in place — so the rule is silenced for
    // this array only. Every other entry here is a real read: keep them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ambientRefreshGate, applySession, authApi, prepareSession,
      clearSession, coordinatorGeneration, sessionQueryBoundary],
  )
  const incomingSession = useTenantHandoffRestoration({
    ambientRefreshGate, clearSession, onConsumed: onHandoffConsumed, queryClient, sessionMutations,
    onSettled: settleStartup,
  })
  const incomingEntry = incomingSession
  useCrossTabSessionRecovery({ accountSlotRef, ambientRefreshGate, applySession, authApi,
    prepareSession,
    clearTenantQueries: sessionQueryBoundary.clear, importedApplyTracker,
    importedSessionTokenRef, invalidate: sessionMutations.invalidate,
    isExplicitRestorationPending: incomingSession?.isPending, meRef, setBootstrapState,
    setCoordinatorGeneration, setMe, setSessionState, setSignedOutReason, setToken, tokenRef })
  const reconcileSession = useCallback((): Promise<SessionPayload | null> => {
    // A terminal fence/logout ends every ambient path at once, synchronously:
    // no refresh-cookie consumption until an explicit login/recovery applies.
    if (ambientRefreshGate.isBlocked()) return Promise.resolve(null)
    const expected = { mode: sessionMode, token }
    const action = resolveSessionRefreshAction({
      currentImportedToken: importedSessionTokenRef.current,
      currentToken: tokenRef.current,
      expected,
      importInFlight: importedMutationsInFlightRef.current > 0,
    })
    if (action !== 'refresh') {
      return Promise.resolve(null)
    }
    return sessionMutations.reconcile()
  }, [ambientRefreshGate, sessionMode, sessionMutations, token])

  const refreshAccessToken = useCallback(async (
    expected?: SessionCredentialSnapshot,
  ): Promise<string | null> => {
    if (ambientRefreshGate.isBlocked()) return null
    const currentToken = tokenRef.current
    const action = resolveSessionRefreshAction({
      currentImportedToken: importedSessionTokenRef.current,
      currentToken,
      expected,
      importInFlight: importedMutationsInFlightRef.current > 0,
    })
    if (action === 'refresh') return sessionMutations.refresh()
    if (currentToken && action === 'clear-imported') {
      // A pasted dump never contains the httpOnly refresh credential. Do not
      // pair its bearer with whichever cookie happens to be in this WebView.
      await clearImportedSession(currentToken)
    }
    return null
  }, [ambientRefreshGate, clearImportedSession, sessionMutations])

  const readSessionCredential = useCallback((): SessionCredentialSnapshot => {
    const currentToken = tokenRef.current
    return {
      mode: currentToken && importedSessionTokenRef.current === currentToken
        ? 'imported'
        : 'renewable',
      token: currentToken,
    }
  }, [])

  // A bearer the API's request admission refuses: one renewal for
  // UnlikeOtherAI's live check, otherwise the session ends with its reason.
  const withholdSelectedContext = useCallback(async (expectedToken: string | null): Promise<void> => {
    if (tokenRef.current !== expectedToken) return
    retireSessionReadSnapshot(
      () => window.localStorage, getBaseUrl() || window.location.origin, expectedToken, tokenRef.current,
    )
    forgetSessionSnapshot()
    meRef.current = null
    setMe(null)
    setSessionState('loading')
    await sessionQueryBoundary.clear()
  }, [sessionQueryBoundary])

  const admission = useAdmissionRecovery({
    clearSessionIfCurrent: clearImportedSession,
    readSessionCredential,
    refreshAccessToken,
    setSignedOutReason,
    withholdSelectedContext,
  })

  const refreshSessionFor = useCallback(async (
    expected: SessionCredentialSnapshot,
  ): Promise<void> => {
    await restoreSessionSnapshot({ admission, ambientRefreshGate, authApi, expected,
      importedSessionTokenRef, meRef, refreshAccessToken, sessionQueryBoundary,
      setBootstrapState, setMe, setSessionState, tokenRef, withholdSelectedContext })
  }, [admission, ambientRefreshGate, authApi, refreshAccessToken, sessionQueryBoundary, withholdSelectedContext])

  const refreshSession = useCallback(
    (): Promise<void> => refreshSessionFor(readSessionCredential()),
    [readSessionCredential, refreshSessionFor],
  )

  const restartSignIn = useInteractiveSignIn({ ambientRefreshGate, clearSession, incomingEntry,
    onStartupSettled: settleStartup, sessionMutations, setCoordinatorGeneration, startupSettled })
  useSessionRestoration({ ambientRefreshGate, readSessionCredential, refreshSessionFor,
    startupRestore: incomingSession, onStartupSettled: settleStartup })

  useAccessTokenRenewal({ clearImportedSession, refreshAccessToken, sessionMode, token })
  useSessionSnapshotPersistence({ accountSlotRef, me, sessionMode, sessionState, token })

  const applyMeResponse = useMemo(() => createLiveMeResponseApplier({
    readCurrentMe: () => meRef.current,
    readCurrentToken: () => tokenRef.current,
    beforeApply: sessionQueryBoundary.beforeApply,
    commit: (nextMe) => {
      activateSessionTeamContent(nextMe)
      meRef.current = nextMe
      setMe(nextMe)
      setBootstrapState(null)
      setSessionState('authenticated')
    },
  }), [sessionQueryBoundary])

  const {
    bootstrap, devLogin, listSignedInAccounts, redeemLoginCode, signInToNewSlot, switchAccount,
  } = useAccountSessions({
    ambientRefreshGate,
    authApi,
    importedMutationsInFlightRef,
    sessionMutations,
  })

  const login = useCallback(async (input: LoginInput): Promise<SessionPayload> => {
    const stagedLanguage = readPendingLanguage()
    const request = 'providerId' in input && input.providerId === 'uoa' && stagedLanguage
      ? { ...input, locale: stagedLanguage }
      : input
    const payload = await signInToNewSlot(request)
    if (stagedLanguage && 'providerId' in input && input.providerId === 'uoa'
      && !payload.localeWriteFailed && readPendingLanguage() === stagedLanguage) {
      clearPendingLanguage()
    }
    return payload
  }, [signInToNewSlot])

  const addAccount = useCallback(async (input: LoginInput): Promise<void> => {
    await signInToNewSlot(input)
  }, [signInToNewSlot])

  const switchToAccount = useCallback(async (slot: string | null): Promise<void> => {
    await switchAccount(slot)
  }, [switchAccount])

  const readCurrentAccountSlot = useCallback(() => accountSlotRef.current, [])
  const readCurrentUserId = useCallback(() => meRef.current?.user.id ?? null, [])
  const readCurrentSessionScope = useCallback(() => {
    const current = meRef.current
    return current && tokenRef.current ? JSON.stringify([current.user.id, current.session.sessionId,
      current.context.organizationId, current.context.teamId, accountSlotRef.current]) : null
  }, [])
  const readCurrentToken = useCallback((): string | null => tokenRef.current, [])

  const setUoaLocale = useCallback(async (locale: string): Promise<void> => {
    await queryClient.cancelQueries({ queryKey: authKeys.me })
    const payload = await sessionMutations.run(() => authApi.refreshWithLocale(locale))
    queryClient.setQueryData(authKeys.me, payload.me)
    if (payload.localeWriteFailed) throw new Error(i18n.t('languageSaveFailed', { ns: 'accountMenu' }))
  }, [authApi, queryClient, sessionMutations])

  const { recoveryExchange, switchContext, switchUoaTeam } = useTeamSessionRecovery({
    accountSlotRef,
    ambientRefreshGate,
    authApi,
    importedSessionTokenRef,
    meRef,
    sessionMutations,
    tokenRef,
  })

  const logout = useSessionLogout({
    accountSlotRef,
    authApi,
    importedApplyTracker,
    listSignedInAccounts,
    meRef,
    readSessionCredential,
    sessionMutations,
    switchAccount,
  })

  const value = useMemo<AuthSessionContextValue>(
    () => ({
      addAccount,
      admission,
      applyMeResponse,
      bootstrap,
      bootstrapState,
      devLogin,
      redeemLoginCode,
      listSignedInAccounts,
      login,
      logout,
      me,
      incomingEntry,
      readCurrentAccountSlot,
      readCurrentUserId,
      readCurrentToken,
      readCurrentSessionScope,
      reconcileSession,
      recoveryExchange,
      refreshAccessToken,
      refreshSession,
      restartSignIn,
      setUoaLocale,
      sessionMode,
      sessionState,
      startupSettled,
      signedOutReason,
      switchAccount: switchToAccount,
      switchContext,
      switchUoaTeam,
      token,
    }),
    [
      addAccount,
      admission,
      applyMeResponse,
      bootstrap,
      bootstrapState,
      devLogin,
      redeemLoginCode,
      listSignedInAccounts,
      login,
      logout,
      me,
      incomingEntry,
      readCurrentAccountSlot,
      readCurrentUserId,
      readCurrentToken,
      readCurrentSessionScope,
      reconcileSession,
      recoveryExchange,
      refreshAccessToken,
      refreshSession,
      restartSignIn,
      setUoaLocale,
      sessionMode,
      sessionState,
      startupSettled,
      signedOutReason,
      switchToAccount,
      switchContext,
      switchUoaTeam,
      token,
    ],
  )

  // Restoration applies only after its credential and entitlement fences. Seed
  // synchronously before ThemeProvider or any other child can mount a read.
  const boot = me && bootStaging.read(me)
  if (boot && seededBoot.current !== me) { seedShellBoot(queryClient, boot); seededBoot.current = me }
  return <AuthSessionContext.Provider value={value}>{children}</AuthSessionContext.Provider>
}
