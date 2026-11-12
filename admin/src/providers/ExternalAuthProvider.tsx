import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { useTranslation } from 'react-i18next'
import type { AuthSessionState } from '@nessie/client-core'
import { ExternalAuthNotice } from '../components/overlays/ExternalAuthNotice'
import i18n from '../i18n/i18n'
import { completeExternalAuthCallback, type ExternalAuthCompletionResult } from '../lib/external-auth-completion'
import { browserHandoffTarget } from '../lib/browser-handoff'
import { completedExternalAuthCallbackCache, readPendingExternalAuth } from '../lib/pkce'
import { isDesktopApp } from '../lib/desktop'
import { isReactNativeWebView } from '../lib/native-shell'
import { NATIVE_EXTERNAL_AUTH_EVENT } from '../lib/native-external-auth'
import { useAuthSession } from './AuthSessionProvider'
import { createApiClient, renewExpiredBearer } from '../lib/api-client'
import { completeNativeConnectionCallback } from '../lib/outbound-oauth'
import { createExternalAuthCallbackHub } from '../lib/external-auth-callback'
import { forgetTenantReturn, readTenantReturn } from '../lib/tenant-return'
import {
  ExternalAuthNavigationContext,
  type ExternalAuthNavigation,
} from './external-auth-navigation'

type NativeCallbackWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieExternalAuthCallback?: (url: string) => Promise<void>
}

type NoticeKey = Exclude<ExternalAuthCompletionResult, { outcome: 'completed' }>['messageKey']

export const ExternalAuthProvider = ({ children }: PropsWithChildren) => {
  const auth = useAuthSession()
  const { addAccount, login, recoveryExchange, sessionState } = auth
  const authRef = useRef(auth)
  authRef.current = auth
  const { t } = useTranslation('auth')
  const [notice, setNotice] = useState<NoticeKey | null>(null)
  const navigateRef = useRef<(path: string) => void>(() => undefined)
  const sessionStateRef = useRef(sessionState)
  sessionStateRef.current = sessionState
  const sessionWaiters = useRef<Array<(state: AuthSessionState) => void>>([])
  const addAccountRef = useRef(addAccount)
  addAccountRef.current = addAccount
  const loginRef = useRef(login)
  loginRef.current = login
  const recoveryRef = useRef(recoveryExchange)
  recoveryRef.current = recoveryExchange

  useEffect(() => {
    if (sessionState === 'loading') return
    const waiters = sessionWaiters.current.splice(0)
    waiters.forEach((resolve) => resolve(sessionState))
  }, [sessionState])

  const hub = useMemo(() => {
    const publishTerminalResult = (messageKey: NoticeKey, returnPath: string, cancelled = false): void => {
      forgetTenantReturn()
      setNotice(messageKey)
      const message = i18n.t(`externalAuth.${messageKey}`, { ns: 'auth' })
      // Settle any screen that started this sign-in and is still showing a
      // spinner (the login screen subscribes while unauthenticated).
      window.dispatchEvent(new CustomEvent(NATIVE_EXTERNAL_AUTH_EVENT, {
        detail: cancelled ? { type: 'cancelled' } : { message, type: 'failed' },
      }))
      navigateRef.current(returnPath)
    }

    return createExternalAuthCallbackHub(async (envelope) => {
      const result = await completeExternalAuthCallback({
        addAccount: (value) => addAccountRef.current(value),
        browserHandoffTarget: browserHandoffTarget(),
        envelope,
        login: (value) => loginRef.current(value),
        recoveryExchange: (value, target, sourceUserId) => recoveryRef.current(value, target, sourceUserId),
        waitForSessionReady: () => {
          const current = sessionStateRef.current
          return current === 'loading'
            ? new Promise((resolve) => sessionWaiters.current.push(resolve))
            : Promise.resolve(current)
        },
      })
      // An old callback does not own the current return, notices, or route.
      if (!result.claimed) {
        // An orphan link still needs a terminal screen. Do not mistake a
        // newer launch (including its pre-PKCE return) for an expired flow.
        if (result.outcome === 'ignored' && !readPendingExternalAuth() && !readTenantReturn()) {
          publishTerminalResult(result.messageKey, result.returnPath)
        }
        return false
      }
      if (result.outcome === 'completed' && result.tenantHandoffUrl) {
        // The session already carries its verified destination. The return
        // is consumed here, once, and the spent callback URL is replaced so
        // Back cannot land on it; the waiting card stays up until the
        // document leaves.
        forgetTenantReturn()
        window.location.replace(result.tenantHandoffUrl)
      } else if (result.outcome === 'completed') {
        navigateRef.current(result.returnPath)
      } else {
        publishTerminalResult(
          result.messageKey,
          result.returnPath,
          result.outcome === 'cancelled',
        )
      }
      return result.claimed
    }, completedExternalAuthCallbackCache, async () => {
      if (readPendingExternalAuth() || readTenantReturn()) return
      publishTerminalResult('expired', '/login')
    }, async (url) => {
      if (sessionStateRef.current === 'loading') {
        await new Promise<AuthSessionState>((resolve) => sessionWaiters.current.push(resolve))
      }
      try {
        const { token, admission, refreshAccessToken, sessionMode } = authRef.current
        const renew = () => refreshAccessToken({ mode: sessionMode, token })
        return await completeNativeConnectionCallback(url,
          createApiClient(token, renew, admission, renewExpiredBearer(sessionMode, renew)).post)
      } catch (error) {
        setNotice('failed')
        throw error
      }
    })
  }, [])

  const registerNavigate = useCallback((navigate: (path: string) => void): (() => void) => {
    navigateRef.current = navigate
    hub.setReady(true)
    const native = window as NativeCallbackWindow
    native.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:external-auth-ready' }))
    return () => {
      hub.setReady(false)
      navigateRef.current = () => undefined
    }
  }, [hub])

  const handleWebLocation = useCallback((url: string, origin: string) => {
    void hub.handleWebUrl(url, origin).catch(() => {
      setNotice('failed')
    })
  }, [hub])

  const value = useMemo<ExternalAuthNavigation>(
    () => ({ handleWebLocation, registerNavigate }),
    [handleWebLocation, registerNavigate],
  )

  useEffect(() => {
    if (isReactNativeWebView()) {
      const target = window as NativeCallbackWindow
      target.__nessieExternalAuthCallback = hub.handleNativeUrl
      target.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:external-auth-ready' }))
    }

    let disposed = false
    let unlisten: (() => void) | undefined
    if (isDesktopApp()) {
      void (async () => {
        const { getCurrent, onOpenUrl } = await import('@tauri-apps/plugin-deep-link')
        const currentUrls = await getCurrent()
        if (disposed) return
        currentUrls?.forEach((url) => void hub.handleNativeUrl(url).catch(() => undefined))
        unlisten = await onOpenUrl((urls) => {
          urls.forEach((url) => void hub.handleNativeUrl(url).catch(() => undefined))
        })
        if (disposed) unlisten()
      })().catch(() => {
        if (!disposed) setNotice('failed')
      })
    }

    return () => {
      disposed = true
      unlisten?.()
      const target = window as NativeCallbackWindow
      if (target.__nessieExternalAuthCallback === hub.handleNativeUrl) {
        delete target.__nessieExternalAuthCallback
      }
    }
  }, [hub])

  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => setNotice(null), 8_000)
    return () => clearTimeout(timer)
  }, [notice])

  return (
    <ExternalAuthNavigationContext.Provider value={value}>
      {children}
      {notice ? <ExternalAuthNotice message={t(`externalAuth.${notice}`)} /> : null}
    </ExternalAuthNavigationContext.Provider>
  )
}
