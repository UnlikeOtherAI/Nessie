import { NativeDictation } from './src/components/NativeDictation'
import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'
import { parseNativeHostedLink } from '@nessie/schemas/native-hosted-link'
import { reportShellFailure } from './src/lib/error-reporting'
import { createNativeLinkSharer, linkShareRequestId, linkShareResultScript, nativeLinkShareContent, parseLinkShareMessage } from './src/lib/native-link-share'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  AppState,
  Linking,
  Platform,
  Share,
  View,
} from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import * as WebBrowser from 'expo-web-browser'
import WebView from 'react-native-webview'
import type { WebViewMessageEvent } from 'react-native-webview/lib/WebViewTypes'
import {
  getAppIcon,
  isAppIconSwitchAvailable,
  setAppIcon,
  type AppIconVariant,
} from './modules/nessie-app-icon'
import {
  addNativeVoiceCallStateListener,
  endNativeVoiceCall,
  getActiveNativeVoiceCallState,
  isNativeVoiceCallAvailable,
  setNativeVoiceCallMuted,
  startNativeVoiceCall,
} from './modules/nessie-voice-call'
import { MobileAdminWebView } from './src/components/MobileAdminWebView'
import { NativeConnectionRecovery } from './src/components/NativeConnectionRecovery'
import {
  nativeShellPresentationFor,
  reduceNativeShellPresentation,
} from './src/components/native-shell-presentation'
import { getIphoneTabBarHostHeight } from './src/lib/iphone-tab-bar'
import { nativeTeamPickerAvailable, useNativeTeamPicker } from './src/components/NativeTeamPicker'
import { androidDockGeometry } from './src/lib/android-tablet-dock'
import {
  chatApiOrigin, chatPreviewEnabled, nativeChatPalette, useNativeChatPreview,
} from './src/components/NativeChatPreview'
import {
  nativeMoreEnabled, onNativeMore, openNativeHome, presentNativeMore, useNativeChannelsHome,
} from './src/components/NativeChannelsHome'
import { NATIVE_MORE_TAB_INDEX } from './src/lib/compact-native-tab-navigation'
import {
  recallNativeTabs, recallNativeTheme, rememberNativeTabs, rememberNativeTheme,
} from './src/lib/native-theme-memory'
import { NativeShellFrame } from './src/components/NativeShellFrame'
import { ADMIN_URL, APP_VARIANT, AUTH_CALLBACK_URL } from './src/app-variant'
import { CALL_JITSI_DOMAIN } from './src/config'
import { useNativeLocale } from './src/i18n/use-native-locale'
import { openAllowedCallExternalUrl } from './src/lib/call-external-url'
import { isConnectorAuthorizationUrl, openConnectorAuthorizationUrl } from './src/lib/connector-authorization'
import { startDevInspector } from './src/lib/dev-inspector'
import {
  createNativeExternalAuthDeliveryQueue,
  externalAuthErrorResult,
  externalAuthSessionCallbackUrl,
  flushNativeExternalAuthDelivery,
  isNativeAuthCallbackUrl,
} from './src/lib/external-auth-delivery'
import { completeExternalAuth } from './src/lib/external-auth-session'
import { createWebViewLinkNavigation } from './src/lib/webview-link-navigation'
import { adminDocumentUrl } from './src/lib/variant-identity'
import { triggerHaptic } from './src/lib/haptics'
import { nativeAppIconScript } from './src/lib/native-app-icon'
import {
  createNativeFileExporter, fileExportResultScript, isFileExportMessage, isNativeFileExportSource,
} from './src/lib/native-file-export'
import { createNativeExportFile, isNativeFileExportAvailable } from './src/lib/native-file-storage'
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
import { handleDictationMessage } from './src/lib/local-dictation'
import { handleNativeShellMessage } from './src/lib/native-shell-message-handler'
import { applyNativeTabIndexChange } from './src/lib/native-tab-index-change'
import { nativeVoiceCallStateScript, nativeVoiceStartRefused, type VoicePage } from './src/lib/native-voice-call'
import { createNativeWebviewActions } from './src/lib/native-webview-actions'
import {
  dismissNativeNotificationCards,
  getNativePushRegistration,
  reconcileNativeAttentionPresentation,
  subscribeToCallPushCancellation,
  subscribeToPushTokenChanges,
  type NativePushRegistration,
} from './src/lib/push-notifications'
import { tabIndexForSection, TABS } from './src/lib/tabs'
import { useDirectAndroidUpdate } from './src/lib/use-direct-android-update'
import { useNativeBootRecovery } from './src/lib/use-native-boot-recovery'
import { isCancelledNativeLoad, isMainDocumentHttpError } from './src/lib/native-load-recovery'
import { useNativePhoneBack } from './src/lib/use-native-phone-back'
import { useNativeKelpie } from './src/lib/use-native-kelpie'
import { useNativeShellDisplay } from './src/lib/use-native-shell-display'

const IS_IPAD = Platform.OS === 'ios' && Platform.isPad
const IS_ANDROID = Platform.OS === 'android'
const NATIVE_PUSH_TOKEN_EVENT = 'nessie:native-push-token'
const LINK_APP = APP_VARIANT.id === 'family' ? 'family' : 'nessie'
const CONSENT_CALLBACK_URL = nativeConsentCallbackUrl(LINK_APP)
/** A room or thread the native Channels home draws itself. */
const NATIVE_CONVERSATION_PATH = /^\/channels\/[0-9a-f-]{36}(\/threads\/[0-9a-f-]{36})?$/i
const Shell = (): React.JSX.Element => {
  const {
    locale: nativeLocale, copy: nativeCopy, ready: nativeLocaleReady, receive: receiveNativeLocale,
  } = useNativeLocale()
  useDirectAndroidUpdate(nativeCopy, nativeLocaleReady)
  const webRef = useRef<WebView>(null)
  const blurTargetRef = useRef<View>(null)
  const display = useNativeShellDisplay()
  const { duoLayout, insets, nativeFormFactor } = display
  const sideTabs = duoLayout !== null
  const [index, setIndex] = useState(() => tabIndexForSection(DEFAULT_LAST_KNOWN_SCREEN.section))
  const [navigationTabs, setNavigationTabs] = useState(TABS)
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
    APP_VARIANT.chrome,
    nativeShellPresentationFor,
  )
  const [dismissCreationMenuVersion, dismissNativeMenus] = useReducer(
    (version: number) => version + 1,
    0,
  )
  const currentPathRef = useRef<string | null>(null)
  const loadingUrl = useRef<string | null>(null)
  const pushSurfaceClientId = useRef(createNativePushSurfaceClientId())
  const nativeAppForeground = useRef(AppState.currentState === 'active')
  const nativePushRegistration = useRef<NativePushRegistration | null>(null)
  const nativePushRegistrationPromise = useRef<Promise<NativePushRegistration | null> | null>(null)
  const externalAuthDeliveries = useRef(createNativeExternalAuthDeliveryQueue())

  const runScript = useCallback((script: string): void => {
    webRef.current?.injectJavaScript(wrapNativeWebViewScript(script))
  }, [])
  const teamPicker = useNativeTeamPicker(runScript)
  const chatPreview = useNativeChatPreview(runScript, nativeLocale)
  // With the native Channels home, no WebView exists while Channels shows. One is
  // created at `webStart` when a web tab, or a screen the home cannot draw, opens.
  const [webStart, setWebStart] = useState<string | null>(null)
  const [webOverChannels, setWebOverChannels] = useState(false)
  // A creation flow (⊕ in the native home) runs in the page it opens, once that page is ready.
  const pendingCreation = useRef<string | null>(null)
  const [usingWebSession, setUsingWebSession] = useState(false)
  const nativeHome = useNativeChannelsHome((path, create) => {
    if (path === '/login' || path === '/login?intent=add-account') setUsingWebSession(true)
    pendingCreation.current = create ?? null
    setWebStart(path)
    setWebOverChannels(true)
  })
  const nativeNavigation = nativeHome.enabled && !usingWebSession
  const channelsIndex = navigationTabs.findIndex(tab => tab.key === 'channels')
  // The native home can open before any web page posts the team palette.
  useEffect(() => {
    if (!nativeHome.enabled) return
    void recallNativeTheme().then(message => { if (message) dispatchPresentation(message) })
    void recallNativeTabs().then(tabs => { if (tabs) setNavigationTabs(current => current === TABS ? tabs : current) })
  }, [nativeHome.enabled])
  const nativeHomeShowing = nativeNavigation && index === channelsIndex && !webOverChannels
  // A page that is still opening reports the Channels section before it reaches the tab it
  // was opened for. Only a page that has settled may move the shell to the native home.
  const webSettled = useRef(false)
  const pageSetIndex = useCallback((value: number | ((current: number) => number)) => setIndex(current => {
    const next = typeof value === 'function' ? value(current) : value
    if (!nativeNavigation) return next
    if (next !== channelsIndex) webSettled.current = true
    return next === channelsIndex && !webSettled.current ? current : next
  }), [channelsIndex, nativeNavigation])
  useEffect(() => { if (nativeHomeShowing) webSettled.current = false }, [nativeHomeShowing])
  const kelpie = useNativeKelpie(ADMIN_URL, runScript)
  const fileExporter = useMemo(() => createNativeFileExporter(
    createNativeExportFile,
    (result) => runScript(fileExportResultScript(result)),
  ), [runScript])
  useEffect(() => () => fileExporter.retire(), [fileExporter])
  const linkSharer = useMemo(() => createNativeLinkSharer(async message => {
    const result = await Share.share(nativeLinkShareContent(message, Platform.OS))
    return result.action === Share.dismissedAction ? 'dismissed' : 'opened'
  }, (id, outcome) => runScript(linkShareResultScript(id, outcome))), [runScript])
  useEffect(() => () => linkSharer.retire(), [linkSharer])

  const voicePage = useRef<VoicePage | null>(null)
  const publishVoiceState = useCallback((state: ReturnType<typeof getActiveNativeVoiceCallState>) => {
    const page = voicePage.current
    if (!page) return
    const script = nativeVoiceCallStateScript(state, page, new URL(ADMIN_URL).origin)
    if (script) runScript(script)
  }, [runScript])

  // The call is native and survives a JS reload; the event stream does not.
  // Republishing the live state on every load is what stops a reload leaving
  // the admin blind while a call is running.
  useEffect(() => {
    if (!isNativeVoiceCallAvailable()) return undefined
    const subscription = addNativeVoiceCallStateListener(publishVoiceState)
    return () => subscription?.remove()
  }, [publishVoiceState])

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
    flushNativeExternalAuthDelivery(externalAuthDeliveries.current, runScript)
  }, [runScript])

  const bootRecovery = useNativeBootRecovery(currentPathRef)
  const connectionRecoveryVisible = bootRecovery.loadState === 'unavailable' || bootRecovery.loadState === 'retrying'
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
      teamPicker: nativeTeamPickerAvailable, chatPreview: chatPreviewEnabled && nativeFormFactor !== 'tablet', chatApiOrigin,
      appIcon,
      bottomInset: insets.bottom,
      clientId: pushSurfaceClientId.current,
      formFactor: nativeFormFactor,
      sideTabs,
      pendingPushPath,
      platform: Platform.OS,
      voiceCall: isNativeVoiceCallAvailable(),
      connectorAuthorizationAcknowledgement: true,
      fileExport: isNativeFileExportAvailable(),
      authCallbackUrl: AUTH_CALLBACK_URL,
      app: APP_VARIANT.id,
    }))
  }, [appIcon, insets.bottom, nativeFormFactor, pendingPushPath, runScript, sideTabs])
  const sourceUri = bootRecovery.reloadNonce === 0
    ? (nativeHome.enabled && webStart ? adminDocumentUrl(ADMIN_URL, webStart).toString() : ADMIN_URL)
    : (() => {
      const url = adminDocumentUrl(ADMIN_URL, bootRecovery.reloadPath ?? '/')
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

  // A sign-in return the operating system opens the app with outside the
  // auth session: Android restarts the app behind Custom Tabs under memory
  // pressure, and the page still holds the sign-in it launched. The admin
  // drops a callback it has already completed, so a second copy of one the
  // session also returned is harmless.
  useEffect(() => {
    const receive = (url: string | null): void => {
      if (!url || !(isNativeAuthCallbackUrl(url, AUTH_CALLBACK_URL)
        || isNativeAuthCallbackUrl(url, CONSENT_CALLBACK_URL) || parseNativeHostedLink(url, LINK_APP))) return
      externalAuthDeliveries.current.enqueue(url)
      flushExternalAuthDelivery()
    }
    void Linking.getInitialURL().then(receive).catch(() => undefined)
    const subscription = Linking.addEventListener('url', ({ url }) => receive(url))
    return () => subscription.remove()
  }, [flushExternalAuthDelivery])

  const runExternalAuth = async (authorizeUrl: string, state?: string, requestedCallback?: unknown): Promise<void> => {
    if (requestedCallback === CONSENT_CALLBACK_URL) {
      const terminal = isConnectorAuthorizationUrl(authorizeUrl)
        ? await completeExternalAuth(authorizeUrl, CONSENT_CALLBACK_URL, state, true)
        : externalAuthErrorResult(CONSENT_CALLBACK_URL, state)
      externalAuthDeliveries.current.enqueue(terminal.callbackUrl)
      flushExternalAuthDelivery()
      return
    }
    const callbackUrl = externalAuthSessionCallbackUrl(requestedCallback, AUTH_CALLBACK_URL)
    const terminal = callbackUrl
      ? await completeExternalAuth(authorizeUrl, callbackUrl, state)
      : externalAuthErrorResult(AUTH_CALLBACK_URL, state)
    externalAuthDeliveries.current.enqueue(terminal.callbackUrl)
    flushExternalAuthDelivery()
  }

  const dictationDocument = useRef(0)
  const onMessage = (event: WebViewMessageEvent): void => {
    let msg: NativeShellMessage
    try {
      msg = JSON.parse(event.nativeEvent.data)
    } catch {
      return
    }
    if (msg?.type === 'nessie:team-picker') {
      teamPicker.receive(msg, event.nativeEvent.url)
      return
    }
    if (msg?.type === 'nessie:menu-column' || msg?.type === 'nessie:channel-panel') {
      chatPreview.receiveColumn(msg, event.nativeEvent.url)
      return
    }
    if (msg?.type === 'nessie:chat-preview') {
      chatPreview.receive(msg, event.nativeEvent.url)
      return
    }
    if (typeof msg?.type === 'string' && msg.type.startsWith('nessie:voice-call-')) {
      if (!isNativeFileExportSource(event.nativeEvent.url, ADMIN_URL)) return
      if (msg.type === 'nessie:voice-call-observe') {
        voicePage.current = msg.ownerKey && msg.generation
          ? { ownerKey: msg.ownerKey, generation: msg.generation } : null
        publishVoiceState(getActiveNativeVoiceCallState())
        return
      }
      const page = voicePage.current
      if (!page || msg.ownerKey !== page.ownerKey || msg.generation !== page.generation) return
    }
    if (msg.type === 'nessie:external-auth' && msg.callbackUrl === CONSENT_CALLBACK_URL
      && !isNativeFileExportSource(event.nativeEvent.url, ADMIN_URL)) return
    if (kelpie.receive(msg, event.nativeEvent.url)) return
    const shareId = linkShareRequestId(msg, event.nativeEvent.url, ADMIN_URL)
    if (shareId) {
      const linkShare = parseLinkShareMessage(msg, event.nativeEvent.url, ADMIN_URL)
      if (linkShare) void linkSharer.receive(linkShare)
      else runScript(linkShareResultScript(shareId, 'failed'))
      return
    }
    if (msg.type === 'nessie:dictation') {
      if (isNativeFileExportSource(event.nativeEvent.url, ADMIN_URL)) {
        const document = dictationDocument.current
        void handleDictationMessage(msg, (script) => {
          if (dictationDocument.current === document) runScript(script)
        })
      }
      return
    }
    receiveNativeLocale(msg)
    if (isFileExportMessage(msg)) {
      if (isNativeFileExportSource(event.nativeEvent.url, ADMIN_URL)) void fileExporter.receive(msg)
      return
    }
    if (msg.type === 'nessie:full-refresh') {
      bootRecovery.fullRefreshWebView()
      return
    }
    handleNativeShellMessage(msg, {
      tabs: navigationTabs,
      setTabs: (tabs) => {
        rememberNativeTabs(tabs)
        setNavigationTabs(tabs)
      },
      acknowledgeExternalAuthDelivery: (id) => externalAuthDeliveries.current.acknowledge(id),
      acknowledgePushPath,
      currentPathRef,
      dismissNativeMenus,
      dismissNotifications: () => void dismissNativeNotificationCards().catch(() => undefined),
      dispatchPresentation: (message) => {
        rememberNativeTheme(message)
        dispatchPresentation(message)
      },
      ensureNativePushRegistration,
      flushExternalAuthDelivery,
      lastKnownScreen,
      markBooted: bootRecovery.markBooted,
      noteBackState: phoneBack.noteBackState,
      noteTransientMenu: active => {
        phoneBack.noteTransientMenu(active)
        if (chatPreviewEnabled && isNativeFileExportSource(event.nativeEvent.url, ADMIN_URL)) {
          chatPreview.setWebMenuOpen(active && !msg.nativePicker)
        }
      },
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
      endNativeVoiceCall: () => void endNativeVoiceCall(msg.ownerKey!).catch(() => undefined),
      runExternalAuth,
      runScript,
      setAppIcon: changeAppIcon,
      setNativeVoiceCallMuted: (muted) => void setNativeVoiceCallMuted(muted, msg.ownerKey!).catch(() => undefined),
      startNativeVoiceCall: (provisioning) => {
        const page = voicePage.current
        if (!page) return
        void startNativeVoiceCall({ ...provisioning, ownerKey: page.ownerKey }).catch(() => {
          // A late rejection belongs only to the document that placed this call.
          const state = nativeVoiceStartRefused(page.ownerKey, getActiveNativeVoiceCallState())
          runScript(nativeVoiceCallStateScript(state, page, new URL(ADMIN_URL).origin))
        })
      },
      screenActiveRef,
      setCurrentPath,
      setIndex: pageSetIndex,
      setLastKnownScreen,
      setScreenBar: (message) => dispatchScreenBar({ message, kind: 'bar' }),
      startScreenBarTransition: (transition) => dispatchScreenBar({ kind: 'transition', transition }),
      triggerHaptic,
    })
  }

  // The More sheet opens a section, or reorders them; the tab bar follows the order.
  const moreActions = useRef<{ select: (id: string) => void; order: (ids: string[]) => void } | null>(null)
  moreActions.current = {
    select: (id) => {
      const next = navigationTabs.findIndex(tab => tab.key === id)
      if (next >= 0) onIndexChange(next)
    },
    order: (ids) => {
      const ordered = ids.flatMap(id => navigationTabs.filter(tab => tab.key === id))
      const rest = navigationTabs.filter(tab => !ids.includes(tab.key))
      const next = [...ordered, ...rest]
      const current = navigationTabs[index]?.key
      rememberNativeTabs(next)
      setNavigationTabs(next)
      setIndex(Math.max(0, next.findIndex(tab => tab.key === current)))
    },
  }
  useEffect(() => onNativeMore(event => {
    if (event.type === 'select') moreActions.current?.select(event.id)
    else moreActions.current?.order(event.ids)
  }), [])

  // Leaving the web: everything the page drove natively goes with it.
  useEffect(() => {
    if (!nativeHomeShowing) return
    chatPreview.retire()
    teamPicker.retire()
    kelpie.retire()
    // The next page reports its own route; an old one must not steer it.
    currentPathRef.current = null
    setCurrentPath(null)
  }, [nativeHomeShowing]) // eslint-disable-line react-hooks/exhaustive-deps
  // A web screen opened over Channels closes once the page comes back to the Channels root,
  // or hands over a conversation the native home can draw, such as a channel it just created.
  const webAway = useRef(false)
  const creationShown = useRef(false)
  useEffect(() => {
    if (webOverChannels) return
    webAway.current = false
    creationShown.current = false
  }, [webOverChannels])
  useEffect(() => {
    if (usingWebSession || !webOverChannels || index !== channelsIndex || !currentPath) return
    if (currentPath !== webStart) webAway.current = true
    if (currentPath === '/channels' && webAway.current) {
      setWebOverChannels(false)
    } else if (currentPath !== webStart && NATIVE_CONVERSATION_PATH.test(currentPath)) {
      openNativeHome(currentPath)
      setWebOverChannels(false)
    }
  }, [channelsIndex, currentPath, index, usingWebSession, webOverChannels, webStart])
  // A creation dialog that closes on the Channels root, cancelled or done, ends the web screen.
  useEffect(() => {
    if (!webOverChannels) return
    if (presentation.creationSuspended) creationShown.current = true
    else if (creationShown.current && currentPath === '/channels') setWebOverChannels(false)
  }, [currentPath, presentation.creationSuspended, webOverChannels])

  const onIndexChange = (next: number): void => nativeNavigation && (next === channelsIndex || nativeHomeShowing)
    ? (() => {
      dismissNativeMenus()
      setWebOverChannels(false)
      if (next !== channelsIndex) setWebStart(navigationTabs[next]?.path ?? '/')
      setIndex(next)
    })()
    : applyNativeTabIndexChange({
    tabs: navigationTabs,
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

  const linkNavigation = createWebViewLinkNavigation({
    adminUrl: ADMIN_URL,
    jitsiDomain: CALL_JITSI_DOMAIN,
    openSystemUrl: (targetUrl) => Linking.openURL(targetUrl),
    openInAppBrowser: (targetUrl) => WebBrowser.openBrowserAsync(targetUrl),
    loadInShell: (targetUrl) => runScript(`window.location.assign(${JSON.stringify(targetUrl)})`),
  })

  return (
    <>
    <NativeShellFrame nativeChatActive={chatPreview.active} stableChatFrame={chatPreview.stableFrame}
      onMore={nativeMoreEnabled ? () => presentNativeMore(
        navigationTabs, index, NATIVE_MORE_TAB_INDEX, nativeChatPalette(presentation, 0, nativeLocale),
      ) : undefined}
      renderNativeHome={nativeHomeShowing ? (theme) => nativeHome.render(theme,
        display.keyboardOpen ? 0 : getIphoneTabBarHostHeight(display.insets.bottom), nativeLocale) : null}
      renderNativeChat={(theme, stack, header) => chatPreview.render(
        display.keyboardOpen ? 0 : Platform.OS === 'android'
          ? display.insets.bottom + androidDockGeometry(display.androidLandscape).contentClearance
          : getIphoneTabBarHostHeight(display.insets.bottom), theme, stack, header,
      )}
      navigationTabs={navigationTabs} blurTargetRef={blurTargetRef} currentPath={currentPath}
      connectionRecoveryVisible={connectionRecoveryVisible}
      dismissCreationMenuVersion={dismissCreationMenuVersion} display={display} index={index}
      initialLoadPending={bootRecovery.initialLoadPending}
      lastKnownScreen={lastKnownScreen} nativeActions={nativeActions} nativeCopy={nativeCopy}
      onIndexChange={onIndexChange} onScreenBarTransitionEnd={onScreenBarTransitionEnd}
      presentation={presentation} runScript={runScript} screenBarState={screenBarState}>
        <MobileAdminWebView chatActive={chatPreview.coversWeb}
          appIcon={appIcon}
          backgroundColor={presentation.background}
          bottomInset={insets.bottom}
          formFactor={nativeFormFactor}
          sideTabs={sideTabs}
          initialPushPathResolved={initialPushPathResolved}
          nativeAppForeground={nativeAppForeground}
          onCacheFailure={bootRecovery.noteLoadFailure}
          onCachePreparing={bootRecovery.noteDocumentPreparing}
          onError={(event) => {
            if (!isCancelledNativeLoad(event.nativeEvent.code)) {
              reportShellFailure(new Error(event.nativeEvent.description), 'webview.load')
              bootRecovery.noteLoadFailure()
            }
          }}
          onHttpError={(event) => {
            reportShellFailure(new Error(`WebView HTTP ${event.nativeEvent.statusCode}`), 'webview.http')
            if (isMainDocumentHttpError(event.nativeEvent.url, loadingUrl.current)) bootRecovery.noteLoadFailure()
          }}
          onLoadEnd={() => {
            teamPicker.documentReady(loadingUrl.current ?? sourceUri)
            chatPreview.documentReady(loadingUrl.current ?? sourceUri)
            const creation = pendingCreation.current
            if (creation) {
              pendingCreation.current = null
              runScript(`(function start(tries){var create=window.__nessieCreateFromPhoneMenu;if(create){create(${
                JSON.stringify(creation)});return}if(tries<50)setTimeout(function(){start(tries+1)},100)})(0);`)
            }
            void kelpie.loaded(loadingUrl.current ?? sourceUri).catch(() => undefined)
            flushExternalAuthDelivery(); bootRecovery.noteLoadEnd()
          }}
          onLoadStart={(url) => {
            teamPicker.retire()
            chatPreview.retire()
            voicePage.current = null
            dictationDocument.current += 1
            kelpie.retire()
            fileExporter.retire()
            linkSharer.retire()
            loadingUrl.current = url
            phoneBack.noteTransientMenu(false)
            dispatchScreenBar({ kind: 'document-start' })
            bootRecovery.noteLoadStart()
          }}
          onMessage={onMessage}
          onRenderProcessGone={() => {
            teamPicker.retire()
            reportShellFailure(new Error('WebView process terminated'), 'webview.process')
            kelpie.retire(); bootRecovery.remountWebView()
          }}
          onOpenWindow={linkNavigation.onOpenWindow}
          onShouldStartLoadWithRequest={linkNavigation.onShouldStartLoadWithRequest}
          pendingPushPath={pendingPushPath}
          platform={Platform.OS}
          pushSurfaceClientId={pushSurfaceClientId.current}
          runScript={runScript}
          sourceUri={sourceUri}
          webRef={webRef}
          webviewKey={bootRecovery.webviewKey}
        />
        {connectionRecoveryVisible ? (
          <NativeConnectionRecovery copy={nativeCopy.connection} onRetry={bootRecovery.fullRefreshWebView}
            presentation={presentation} retrying={bootRecovery.loadState === 'retrying'} />
        ) : null}
    </NativeShellFrame>
    {teamPicker.render(presentation, nativeLocale)}
    </>
  )
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <Shell />
      <NativeDictation />
    </SafeAreaProvider>
  )
}
