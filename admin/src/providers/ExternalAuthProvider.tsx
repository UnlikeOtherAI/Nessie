import { reportAdminFault } from '../lib/error-reporting-client'
import {
  useCallback,
  useEffect,
  useEffectEvent,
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
import { completedExternalAuthCallbackCache, readPendingExternalAuth, settlePortableSignIn } from '../lib/pkce'
import { isDesktopApp } from '../lib/desktop'
import { isReactNativeWebView } from '../lib/native-shell'
import { NATIVE_EXTERNAL_AUTH_EVENT } from '../lib/native-external-auth'
import { useAuthSession } from './AuthSessionProvider'
import { createExternalAuthCallbackHub } from '../lib/external-auth-callback'
import { useTenantHost } from '../facades/team/tenant-host'
import { useEntryDeparture } from './EntryStageProvider'
import { isNativeShell } from '../lib/tenant-navigation'
import { forgetTenantReturn, readTenantReturn } from '../lib/tenant-return'
import { finishNativeConsent, isNativeConsentReturn, nativeConsentApp, requestNativeConsentRefresh } from '../lib/native-consent-return'
import { useNativeHostedLink } from './useNativeHostedLink'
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
  const { addAccount, login, recoveryExchange, sessionState } = useAuthSession()
  const { t } = useTranslation('auth')
  const { t: shellText } = useTranslation('shell')
  const [notice, setNotice] = useState<NoticeKey | null>(null)
  const [linkUnavailable, setLinkUnavailable] = useState(false)
  const navigateRef = useRef<((path: string, state?: unknown) => void) | null>(null)
  const pendingNavigationRef = useRef<{ path: string; state?: unknown } | null>(null)
  const navigateWhenReady = useCallback((path: string, state?: unknown): void => {
    if (navigateRef.current) navigateRef.current(path, state)
    else pendingNavigationRef.current = { path, state }
  }, [])
  const showLinkUnavailable = useCallback(() => setLinkUnavailable(true), [])
  const receiveHostedLink = useNativeHostedLink(navigateWhenReady, showLinkUnavailable)
  const sessionStateRef = useRef(sessionState)
  sessionStateRef.current = sessionState
  const sessionWaiters = useRef<Array<(state: AuthSessionState) => void>>([])
  const addAccountRef = useRef(addAccount)
  addAccountRef.current = addAccount
  const loginRef = useRef(login)
  loginRef.current = login
  const recoveryRef = useRef(recoveryExchange)
  recoveryRef.current = recoveryExchange
  const depart = useEntryDeparture()
  // Applying the exchanged session updates the departure scope while the code
  // is still in flight. Keep one callback queue until it records completion.
  const departRef = useRef(depart)
  departRef.current = depart
  // The shared browser entry: the product's own origin on a deployment whose
  // teams live at their own addresses (layouts/tenant/HostedBrowserEntry.tsx).
  const { data: host } = useTenantHost()
  const sharedEntryTeamDomain = useRef<string | null>(null)
  // The family address is not the shared entry: a sign-in there stays there
  // and the shell decides whether the session's team lives here
  // (HostedBrowserEntry), so the answers the family website left in this
  // origin's storage are never carried away before they are used.
  sharedEntryTeamDomain.current = host?.kind === null && !host.interfaceApp && !isNativeShell()
    ? host.teamHostBaseDomain ?? null : null

  useEffect(() => {
    if (sessionState === 'loading') return
    const waiters = sessionWaiters.current.splice(0)
    waiters.forEach((resolve) => resolve(sessionState))
  }, [sessionState])

  const hub = useMemo(() => {
    const publishTerminalResult = (messageKey: NoticeKey, returnPath: string, silent = false): void => {
      forgetTenantReturn()
      const message = i18n.t(`externalAuth.${messageKey}`, { ns: 'auth' })
      // In a native shell already showing /login, LoginPage renders the inline
      // alert from NATIVE_EXTERNAL_AUTH_EVENT; omit the floating notice so a
      // real failure is never drawn twice.
      const inlineOnNativeLogin = !silent && isReactNativeWebView()
        && returnPath === '/login' && window.location.pathname.endsWith('/login')
      if (!silent && !inlineOnNativeLogin) setNotice(messageKey)
      // Settle any screen that started this sign-in and is still showing a
      // spinner (the login screen subscribes while unauthenticated).
      window.dispatchEvent(new CustomEvent(NATIVE_EXTERNAL_AUTH_EVENT, {
        detail: silent ? { type: 'cancelled' } : { message, type: 'failed' },
      }))
      navigateWhenReady(returnPath)
    }

    return createExternalAuthCallbackHub(async (envelope) => {
      // A sign-in that asked to finish on a team's address came back here.
      settlePortableSignIn(envelope.callback.state)
      const result = await completeExternalAuthCallback({
        addAccount: (value) => addAccountRef.current(value),
        browserHandoffTarget: browserHandoffTarget(),
        sharedEntryTeamDomain: sharedEntryTeamDomain.current,
        envelope,
        login: (value) => loginRef.current(value),
        onExchangeError: (error) => {
          if (isDesktopApp()) reportAdminFault(error, 'auth', { faultCode: 'tauri_auth_exchange' })
        },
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
        // An orphan link still lands cleanly on /login without showing a stale
        // error banner. Do not mistake a newer launch for an orphan flow.
        if (result.outcome === 'ignored' && !readPendingExternalAuth() && !readTenantReturn()) {
          publishTerminalResult(result.messageKey, result.returnPath, true)
        }
        return false
      }
      if (result.outcome === 'completed' && result.tenantHandoffUrl) {
        // The session already carries its verified destination. The return
        // is consumed here, once, and the spent callback URL is replaced so
        // Back cannot land on it; the waiting card stays up until the
        // document leaves.
        forgetTenantReturn()
        departRef.current(result.tenantHandoffUrl, { replace: true })
      } else if (result.outcome === 'completed') {
        navigateWhenReady(result.returnPath)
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
      publishTerminalResult('expired', '/login', true)
    })
  }, [navigateWhenReady])

  const registerNavigate = useCallback((navigate: (path: string, state?: unknown) => void): (() => void) => {
    navigateRef.current = navigate
    // Applying a session can temporarily remove the router while appearance
    // resolves. Its completed callback still owns a destination on remount.
    const pending = pendingNavigationRef.current
    pendingNavigationRef.current = null
    if (pending) navigate(pending.path, pending.state)
    hub.setReady(true)
    const native = window as NativeCallbackWindow
    native.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:external-auth-ready' }))
    return () => {
      if (navigateRef.current !== navigate) return
      hub.setReady(false)
      navigateRef.current = null
    }
  }, [hub])

  const handleWebLocation = useCallback((url: string, origin: string) => {
    void hub.handleWebUrl(url, origin).catch(() => {
      setNotice('failed')
    })
  }, [hub])

  const handleNativeUrl = useEffectEvent(async (url: string): Promise<void> => {
    if (receiveHostedLink(url)) return
    if (!isNativeConsentReturn(url, nativeConsentApp())) return hub.handleNativeUrl(url)
    if (sessionStateRef.current === 'loading') {
      await new Promise<AuthSessionState>((resolve) => sessionWaiters.current.push(resolve))
    }
    const result = finishNativeConsent(url)
    if (!result) return
    if (result.connected) requestNativeConsentRefresh()
    navigateWhenReady(result.path, result.retryReturnPath ? { consentReturnPath: result.retryReturnPath } : undefined)
  })

  const value = useMemo<ExternalAuthNavigation>(
    () => ({ handleWebLocation, registerNavigate }),
    [handleWebLocation, registerNavigate],
  )

  useEffect(() => {
    const receive = (url: string) => handleNativeUrl(url)
    if (isReactNativeWebView()) {
      const target = window as NativeCallbackWindow
      target.__nessieExternalAuthCallback = receive
      target.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:external-auth-ready' }))
    }

    let disposed = false
    let unlisten: (() => void) | undefined
    if (isDesktopApp()) {
      let receivedOpen = false
      void (async () => {
        const { getCurrent, onOpenUrl } = await import('@tauri-apps/plugin-deep-link')
        if (disposed) return
        const deliver = (urls: string[]) => {
          if (!disposed) urls.forEach((url) => void receive(url).catch((error: unknown) => {
            if (!disposed) reportAdminFault(error, 'auth', { faultCode: 'tauri_auth_callback' })
          }))
        }
        unlisten = await onOpenUrl((urls) => {
          receivedOpen = true
          deliver(urls)
        })
        if (disposed) { unlisten(); return }
        // Tauri retains its last URL. Read it at startup only, and give a
        // newer OS open event precedence if it arrives during that read.
        const currentUrls = await getCurrent()
        if (!receivedOpen && currentUrls) deliver(currentUrls)
      })().catch((error: unknown) => {
        if (!disposed) reportAdminFault(error, 'auth', { faultCode: 'tauri_auth_listener' })
        if (!disposed && !receivedOpen) setNotice('failed')
      })
    }

    return () => {
      disposed = true
      unlisten?.()
      const target = window as NativeCallbackWindow
      if (target.__nessieExternalAuthCallback === receive) {
        delete target.__nessieExternalAuthCallback
      }
    }
  }, [])

  useEffect(() => {
    if (!notice && !linkUnavailable) return undefined
    const timer = setTimeout(() => { setNotice(null); setLinkUnavailable(false) }, 8_000)
    return () => clearTimeout(timer)
  }, [linkUnavailable, notice])

  return (
    <ExternalAuthNavigationContext.Provider value={value}>
      {children}
      {notice ? <ExternalAuthNotice message={t(`externalAuth.${notice}`)} />
        : linkUnavailable ? <ExternalAuthNotice message={shellText('tenantPortal.addressUnavailable')} /> : null}
    </ExternalAuthNavigationContext.Provider>
  )
}
