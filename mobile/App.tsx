import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  AppState,
  Linking,
  Platform,
  View,
} from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import WebView from 'react-native-webview'
import type { ShouldStartLoadRequest, WebViewMessageEvent } from 'react-native-webview/lib/WebViewTypes'
import {
  getAppIcon,
  isAppIconSwitchAvailable,
  setAppIcon,
  type AppIconVariant,
} from './modules/nessie-app-icon'
import {
  acknowledgeNativeVoiceCallFault,
  addNativeVoiceCallStateListener,
  endNativeVoiceCall,
  getActiveNativeVoiceCallState,
  getPendingNativeVoiceCallFaults,
  isNativeVoiceCallAvailable,
  setNativeVoiceCallMuted,
  startNativeVoiceCall,
} from './modules/nessie-voice-call'
import { MobileRecoveryBoundary, MobileRecoveryView } from './src/components/MobileRecoveryBoundary'
import { MobileAdminWebView } from './src/components/MobileAdminWebView'
import {
  DEFAULT_NATIVE_SHELL_PRESENTATION,
  reduceNativeShellPresentation,
} from './src/components/native-shell-presentation'
import { NativeShellFrame } from './src/components/NativeShellFrame'
import {
  ADMIN_URL,
  CALL_JITSI_DOMAIN,
} from './src/config'
import { useNativeLocale } from './src/i18n/use-native-locale'
import { internalAdminPath, isAdminBridgeSender } from './src/lib/admin-url'
import { openAllowedCallExternalUrl, webViewNavigationDisposition } from './src/lib/call-external-url'
import { openConnectorAuthorizationUrl } from './src/lib/connector-authorization'
import { startDevInspector } from './src/lib/dev-inspector'
import {
  createNativeExternalAuthDeliveryQueue,
  flushNativeExternalAuthDelivery,
  type NativeExternalAuthDeliveryQueue,
} from './src/lib/external-auth-delivery'
import { reportMobileFault } from './src/lib/error-reporting'
import { completeExternalAuth } from './src/lib/external-auth-session'
import { triggerHaptic } from './src/lib/haptics'
import { nativeAppIconScript } from './src/lib/native-app-icon'
import { requestNativeAvatarRefresh } from './src/lib/native-avatar-source'
import { shouldInstallNativeBackHandler } from './src/lib/native-phone-navigation'
import { useNativePushNavigation } from './src/lib/native-push-navigation'
import {
  DEFAULT_NATIVE_SCREEN_BAR_STATE,
  reduceNativeScreenBar,
} from './src/lib/native-screen-bar-state'
import {
  createNativePushSurfaceClientId,
  nativeAppForegroundScript,
  nativePushPathScript,
  nativeShellInfoScript,
  wrapNativeWebViewScript,
} from './src/lib/native-shell'
import {
  DEFAULT_LAST_KNOWN_SCREEN,
  isAuthGateRoute,
  type LastKnownScreen,
} from './src/lib/native-shell-layout'
import type { NativeShellMessage } from './src/lib/native-shell-message'
import { handleNativeShellMessage } from './src/lib/native-shell-message-handler'
import { applyNativeTabIndexChange } from './src/lib/native-tab-index-change'
import { nativeVoiceCallStateScript } from './src/lib/native-voice-call'
import { createNativeWebviewActions } from './src/lib/native-webview-actions'
import {
  dismissNativeNotificationCards,
  getNativePushRegistration,
  reconcileNativeAttentionPresentation,
  subscribeToCallPushCancellation,
  subscribeToPushTokenChanges,
  type NativePushRegistration,
} from './src/lib/push-notifications'
import { tabIndexForSection } from './src/lib/tabs'
import { useDirectAndroidUpdate } from './src/lib/use-direct-android-update'
import { useNativeBootRecovery } from './src/lib/use-native-boot-recovery'
import { useNativePhoneBack } from './src/lib/use-native-phone-back'
import { useNativeShellDisplay } from './src/lib/use-native-shell-display'

const IS_IPAD = Platform.OS === 'ios' && Platform.isPad
const IS_ANDROID = Platform.OS === 'android'
const NATIVE_PUSH_TOKEN_EVENT = 'nessie:native-push-token'
const Shell = ({ externalAuthDeliveries }: {
  externalAuthDeliveries: NativeExternalAuthDeliveryQueue
}): React.JSX.Element => {
  const { copy: nativeCopy, ready: nativeLocaleReady, receive: receiveNativeLocale } = useNativeLocale()
  useDirectAndroidUpdate(nativeCopy, nativeLocaleReady)
  const webRef = useRef<WebView>(null)
  const blurTargetRef = useRef<View>(null)
  const display = useNativeShellDisplay()
  const { insets, nativeFormFactor } = display
  const [index, setIndex] = useState(() => tabIndexForSection(DEFAULT_LAST_KNOWN_SCREEN.section))
  const [currentPath, setCurrentPath] = useState<string | null>(null)
  // The shell's last-known picture of what the WebView is showing, built
  // entirely from `nessie:screen` messages (native-shell-message-handler.ts)
  // — never by matching `currentPath` against a copy of the admin's routing
  // table. `currentPath` above still tracks `nessie:route` for push-path
  // bookkeeping (boot recovery, notification/push registration), which is a
  // separate concern from tab selection and root-ness.
  const [lastKnownScreen, setLastKnownScreen] = useState<LastKnownScreen>(DEFAULT_LAST_KNOWN_SCREEN)
  // What the native navigation bar shows, and what it is moving between: a
  // descriptor per layer, because a transition needs both ends of it. Empty
  // until the first `nessie:screen-bar` of a cold start arrives, which is why
  // the band renders bare rather than guessing.
  const [screenBarState, dispatchScreenBar] = useReducer(
    reduceNativeScreenBar,
    DEFAULT_NATIVE_SCREEN_BAR_STATE,
  )
  // Once a `nessie:screen` message has arrived it is authoritative for
  // hardware Back consumption; a `nessie:back-state` kept around during the
  // admin's transition no longer overrides it (native-shell-message-handler.ts).
  const screenActiveRef = useRef(false)
  const [presentation, dispatchPresentation] = useReducer(
    reduceNativeShellPresentation,
    DEFAULT_NATIVE_SHELL_PRESENTATION,
  )
  const [dismissCreationMenuVersion, dismissNativeMenus] = useReducer(
    (version: number) => version + 1,
    0,
  )
  const currentPathRef = useRef<string | null>(null)
  const pushSurfaceClientId = useRef(createNativePushSurfaceClientId())
  const nativeAppForeground = useRef(AppState.currentState === 'active')
  const nativePushRegistration = useRef<NativePushRegistration | null>(null)
  const nativePushRegistrationPromise = useRef<Promise<NativePushRegistration | null> | null>(null)
  const authReadyWebviewKey = useRef<number | null>(null)
  const bootRecovery = useNativeBootRecovery(currentPathRef)
  const { acceptsWebViewEvents, webviewKey } = bootRecovery

  const runScript = useCallback((script: string): void => {
    webRef.current?.injectJavaScript(wrapNativeWebViewScript(script))
  }, [])

  // The call is native and survives a JS reload; the event stream does not.
  // Republishing the live state on every load is what stops a reload leaving
  // the admin blind while a call is running.
  useEffect(() => {
    if (!isNativeVoiceCallAvailable()) return undefined
    const consumeVoiceFaults = (): void => {
      for (const { id, code } of getPendingNativeVoiceCallFaults()) {
        if (code === 'connection') reportMobileFault('voice_connection_failed')
        else if (code === 'audio') reportMobileFault('voice_audio_failed')
        else if (code === 'controller') reportMobileFault('voice_controller_failed')
        acknowledgeNativeVoiceCallFault(id)
      }
    }
    const subscription = addNativeVoiceCallStateListener((state) => {
      consumeVoiceFaults()
      runScript(nativeVoiceCallStateScript(state))
    })
    consumeVoiceFaults()
    runScript(nativeVoiceCallStateScript(getActiveNativeVoiceCallState()))
    return () => subscription?.remove()
  }, [runScript])

  // Held in state so every later page load is told the icon in effect through
  // the shell info, not only the page that asked for the change.
  const [appIcon, setAppIconState] = useState(() => (isAppIconSwitchAvailable() ? getAppIcon() : null))
  const changeAppIcon = useCallback((icon: AppIconVariant): void => {
    void setAppIcon(icon)
      .catch(() => getAppIcon())
      .then((applied) => {
        setAppIconState(applied)
        runScript(nativeAppIconScript(applied))
      })
  }, [runScript])

  const flushExternalAuthDelivery = useCallback((): void => {
    if (!acceptsWebViewEvents() || authReadyWebviewKey.current !== webviewKey || !webRef.current) return
    flushNativeExternalAuthDelivery(externalAuthDeliveries, runScript)
  }, [acceptsWebViewEvents, externalAuthDeliveries, runScript, webviewKey])

  useEffect(() => externalAuthDeliveries.subscribe(flushExternalAuthDelivery), [
    externalAuthDeliveries, flushExternalAuthDelivery,
  ])
  const phoneBack = useNativePhoneBack(
    shouldInstallNativeBackHandler(IS_ANDROID),
    runScript,
  )

  const cachePushPath = useCallback((path: string): void => {
    runScript(nativePushPathScript(path))
  }, [runScript])
  const {
    acknowledgePushPath,
    initialPushPathResolved,
    pendingPushPath,
    replayPendingPushPath,
  } = useNativePushNavigation({
    cachePushPath,
  })

  // Orientation changes keep the WebView mounted. Re-publish the shell shape
  // so the hosted admin switches between the phone stack and fixed two-column
  // layout without relying on a reload.
  useEffect(() => {
    runScript(nativeShellInfoScript({
      appIcon,
      bottomInset: insets.bottom,
      clientId: pushSurfaceClientId.current,
      formFactor: nativeFormFactor,
      pendingPushPath,
      platform: Platform.OS,
      voiceCall: isNativeVoiceCallAvailable(),
    }))
  }, [appIcon, insets.bottom, nativeFormFactor, pendingPushPath, runScript])
  const sourceUri = bootRecovery.reloadNonce === 0
    ? ADMIN_URL
    : (() => {
      const url = new URL(internalAdminPath(bootRecovery.reloadPath) ?? '/', ADMIN_URL)
      url.searchParams.set('__boot', String(bootRecovery.reloadNonce))
      return url.toString()
    })()

  const navigateTo = useCallback((path: string): void => {
    runScript(`window.__nessieNavigate && window.__nessieNavigate(${JSON.stringify(path)});`)
  }, [runScript])

  const sendNativePushRegistration = useCallback((registration: NativePushRegistration): void => {
    runScript(
      `window.dispatchEvent(new CustomEvent(${JSON.stringify(NATIVE_PUSH_TOKEN_EVENT)}, { detail: ${
        JSON.stringify(registration)
      } }));`,
    )
  }, [runScript])

  const publishNativePushRegistration = useCallback((registration: NativePushRegistration): void => {
    nativePushRegistration.current = registration
    const current = currentPathRef.current
    if (current && !isAuthGateRoute(current)) {
      sendNativePushRegistration(registration)
    }
  }, [sendNativePushRegistration])

  const ensureNativePushRegistration = (): void => {
    if (nativePushRegistration.current) {
      sendNativePushRegistration(nativePushRegistration.current)
      return
    }
    if (nativePushRegistrationPromise.current) {
      return
    }
    const registrationPromise = getNativePushRegistration()
    nativePushRegistrationPromise.current = registrationPromise
    void registrationPromise
      .then((registration) => {
        if (!registration) return
        publishNativePushRegistration(registration)
      })
      .catch(() => undefined)
      .finally(() => {
        if (nativePushRegistrationPromise.current === registrationPromise) {
          nativePushRegistrationPromise.current = null
        }
      })
  }

  useEffect(() => {
    // Dev-only: expose the AppReveal debug server for on-device inspection.
    startDevInspector()
  }, [])

  useEffect(
    () => subscribeToPushTokenChanges(publishNativePushRegistration),
    [publishNativePushRegistration],
  )

  useEffect(() => subscribeToCallPushCancellation(), [])

  // An upload in the WebView bumps the revision without changing the URL.
  useEffect(() => {
    if (presentation.teamAvatarRevision > 0) requestNativeAvatarRefresh()
  }, [presentation.teamAvatarRevision])

  // WKWebView does not reliably emit `visibilitychange` while React Native is
  // backgrounding the app. Tell the hosted admin explicitly so it clears its
  // page-aware push target before iOS suspends the WebView.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      nativeAppForeground.current = nextState === 'active'
      runScript(nativeAppForegroundScript(nativeAppForeground.current))
      if (nativeAppForeground.current) {
        // The team avatar may have been replaced on another device while the
        // app was away; its URL never changes, so revalidate on return.
        requestNativeAvatarRefresh()
        // ASWebAuthenticationSession may finish before WKWebView is ready to
        // execute injected JavaScript. The result stays in the native queue
        // until the SPA acknowledges it, so app activation is the exact event
        // that safely replays an unacknowledged callback.
        flushExternalAuthDelivery()
        void dismissNativeNotificationCards().catch(() => undefined)
      }
    })
    return () => subscription.remove()
  }, [flushExternalAuthDelivery, runScript])

  const nativeActions = useMemo(() => createNativeWebviewActions(runScript), [runScript])
  const onScreenBarTransitionEnd = useCallback(() => dispatchScreenBar({ kind: 'transition-end' }), [])

  const runExternalAuth = async (authorizeUrl: string, state?: string): Promise<void> => {
    const terminal = await completeExternalAuth(authorizeUrl, state)
    externalAuthDeliveries.enqueue(terminal.callbackUrl)
  }

  const onMessage = (event: WebViewMessageEvent): void => {
    if (!acceptsWebViewEvents() || !isAdminBridgeSender(event.nativeEvent.url, ADMIN_URL, IS_ANDROID)) return
    let msg: NativeShellMessage
    try {
      const value: unknown = JSON.parse(event.nativeEvent.data)
      if (!value || typeof value !== 'object' || Array.isArray(value)
        || !('type' in value) || typeof value.type !== 'string') {
        reportMobileFault('bridge_malformed')
        return
      }
      msg = value as NativeShellMessage
    } catch {
      reportMobileFault('bridge_malformed')
      return
    }
    try {
      dispatchMessage(msg)
    } catch (error) {
      reportMobileFault('bridge_handler_failed', error)
    }
  }

  const dispatchMessage = (msg: NativeShellMessage): void => {
    if (msg.type === 'nessie:external-auth-ready') authReadyWebviewKey.current = webviewKey
    if (msg.type === 'nessie:external-auth-callback-failed' || msg.type === 'nessie:external-auth-ack-failed') {
      if (Number.isSafeInteger(msg.id) && externalAuthDeliveries.head()?.id === msg.id) {
        reportMobileFault(msg.type === 'nessie:external-auth-callback-failed'
          ? 'auth_callback_failed' : 'auth_ack_failed')
      }
      return
    }
    if (msg.type === 'nessie:external-auth-delivered' && !Number.isSafeInteger(msg.id)) {
      reportMobileFault('auth_ack_failed')
      return
    }
    receiveNativeLocale(msg)
    if (msg.type === 'nessie:full-refresh') {
      bootRecovery.fullRefreshWebView()
      return
    }
    handleNativeShellMessage(msg, {
      acknowledgeExternalAuthDelivery: (id) => externalAuthDeliveries.acknowledge(id),
      acknowledgePushPath,
      currentPathRef,
      dismissNativeMenus,
      dismissNotifications: () => void dismissNativeNotificationCards().catch(() => undefined),
      dispatchPresentation,
      ensureNativePushRegistration,
      flushExternalAuthDelivery,
      lastKnownScreen,
      markBooted: bootRecovery.markBooted,
      noteBackState: phoneBack.noteBackState,
      openConnectorAuthorization: (url) => openConnectorAuthorizationUrl(
        url,
        (targetUrl) => Linking.openURL(targetUrl),
      ),
      openExternalUrl: (url) => openAllowedCallExternalUrl(
        url,
        { jitsiDomain: CALL_JITSI_DOMAIN },
        (targetUrl) => Linking.openURL(targetUrl),
      ),
      reconcileNativeAttention: async (total) => reconcileNativeAttentionPresentation(total),
      replayPendingPushPath,
      endNativeVoiceCall: () => void endNativeVoiceCall().catch(() => undefined),
      runExternalAuth: (url, state) => runExternalAuth(url, state)
        .catch((error) => reportMobileFault('auth_callback_failed', error)),
      runScript,
      setAppIcon: changeAppIcon,
      setNativeVoiceCallMuted: (muted) => void setNativeVoiceCallMuted(muted).catch(() => undefined),
      startNativeVoiceCall: (provisioning) => void startNativeVoiceCall(provisioning)
        .catch(() => reportMobileFault('voice_controller_failed')),
      screenActiveRef,
      setCurrentPath,
      setIndex,
      setLastKnownScreen,
      setScreenBar: (message) => dispatchScreenBar({ message, kind: 'bar' }),
      startScreenBarTransition: (transition) => dispatchScreenBar({ kind: 'transition', transition }),
      triggerHaptic,
    })
  }

  const onIndexChange = (next: number): void => applyNativeTabIndexChange({
    closeSearchOverlay: nativeActions.closeSearchOverlay,
    closeTransientMenus: nativeActions.closeTransientMenus,
    dismissNativeMenus,
    isIpad: IS_IPAD,
    navigateTo,
    next,
    openSearchOverlay: nativeActions.openSearchOverlay,
    runScript,
    setIndex,
  })

  const onShouldStartLoadWithRequest = (request: ShouldStartLoadRequest): boolean => {
    const disposition = webViewNavigationDisposition(request, {
      adminUrl: ADMIN_URL,
      jitsiDomain: CALL_JITSI_DOMAIN,
    })
    if (disposition === 'externalize') {
      openAllowedCallExternalUrl(
        request.url,
        { jitsiDomain: CALL_JITSI_DOMAIN },
        (targetUrl) => Linking.openURL(targetUrl),
      )
    } else if (disposition === 'block') {
      console.warn('[mobile] blocked top-level WebView navigation outside Nessie')
    }
    return disposition === 'allow'
  }

  if (bootRecovery.recoveryExhausted) {
    return <MobileRecoveryView copy={nativeCopy.recovery} onRetry={bootRecovery.fullRefreshWebView} />
  }

  return (
    <NativeShellFrame blurTargetRef={blurTargetRef} currentPath={currentPath}
      dismissCreationMenuVersion={dismissCreationMenuVersion} display={display} index={index}
      lastKnownScreen={lastKnownScreen} nativeActions={nativeActions} nativeCopy={nativeCopy}
      onIndexChange={onIndexChange} onScreenBarTransitionEnd={onScreenBarTransitionEnd}
      presentation={presentation} runScript={runScript} screenBarState={screenBarState}>
        <MobileAdminWebView
          appIcon={appIcon}
          backgroundColor={presentation.background}
          bottomInset={insets.bottom}
          formFactor={nativeFormFactor}
          initialPushPathResolved={initialPushPathResolved}
          nativeAppForeground={nativeAppForeground}
          onError={bootRecovery.onError}
          onHttpError={bootRecovery.onHttpError}
          onLoadEnd={bootRecovery.noteLoadEnd}
          onLoadStart={({ nativeEvent }) => {
            if (!acceptsWebViewEvents() || (IS_ANDROID && !nativeEvent.loading)) return
            authReadyWebviewKey.current = null
            dispatchScreenBar({ kind: 'document-start' })
            bootRecovery.noteLoadStart()
          }}
          onMessage={onMessage}
          onContentProcessDidTerminate={() => bootRecovery.recoverRenderer('terminated')}
          onRenderProcessGone={({ nativeEvent }) => {
            bootRecovery.recoverRenderer(nativeEvent.didCrash === true ? 'crash' : 'killed')
          }}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          pendingPushPath={pendingPushPath}
          platform={Platform.OS}
          pushSurfaceClientId={pushSurfaceClientId.current}
          runScript={runScript}
          sourceUri={sourceUri}
          webRef={webRef}
          webviewKey={bootRecovery.webviewKey}
        />
    </NativeShellFrame>
  )
}

export default function App(): React.JSX.Element {
  const [externalAuthDeliveries] = useState(createNativeExternalAuthDeliveryQueue)
  return (
    <SafeAreaProvider>
      <MobileRecoveryBoundary><Shell externalAuthDeliveries={externalAuthDeliveries} /></MobileRecoveryBoundary>
    </SafeAreaProvider>
  )
}
