import { NativeDictation } from './src/components/NativeDictation'
import { DictationPaletteProvider } from './src/components/DictationSurface'
import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'
import { parseNativeHostedLink } from '@nessie/schemas/native-hosted-link'
import { reportMobileFault } from './src/lib/error-reporting'
import { createNativeLinkSharer, linkShareRequestId, linkShareResultScript, nativeLinkShareContent, parseLinkShareMessage } from './src/lib/native-link-share'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  AppState,
  Linking,
  PermissionsAndroid,
  Platform,
  Share,
  View,
} from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import * as WebBrowser from 'expo-web-browser'
import type WebView from 'react-native-webview'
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
import { AndroidPage, cancelAndroidLaunch, hasAndroidPages, rememberAndroidLaunch, returningToAndroid } from './src/components/AndroidPages'
import {
  androidLaunchFallback, androidLaunchTimeout, androidPageColumns, androidPageTab, isComposePage,
  launchDestination, launchTab, returningMenu, returningTab,
} from './src/lib/android-pages'
import { belongsToPageConsent } from './src/lib/android-consent'
import { NativeConnectionRecovery } from './src/components/NativeConnectionRecovery'
import {
  nativeShellPresentationFor,
  reduceNativeShellPresentation,
  createDocumentPalette,
  restoreNativeShellPresentation,
  shouldAcceptPresentationMessage,
  shouldPersistStartupTheme,
  startupThemeSnapshot,
} from './src/components/native-shell-presentation'
import { getIphoneTabBarHostHeight, iphoneNavigationBarHeight } from './src/lib/iphone-tab-bar'
import { nativeTeamPickerAvailable, useNativeTeamPicker } from './src/components/NativeTeamPicker'
import { androidComposeClearance } from './src/lib/android-tablet-dock'
import {
  chatApiOrigin, chatPreviewEnabled, nativeChatCapabilities, sendNativeStack, useNativeChatPreview,
} from './src/components/NativeChatPreview'
import { nativeChatPalette } from './src/components/native-chat-palette'
import {
  isNativeCreationAction, nativeStackBar, nativeStackSections, nativeStackTab, PAD_DETAIL_BAR_SLOTS,
  PAD_LIST_BAR_SLOTS, parseNativeStackMessage,
} from './src/lib/native-stack'
import { ANDROID_PAGE_HANDOFF_MS, parseScreenBarMessage, SHELL_LAYER_KEY } from '@nessie/screen-bar'
import {
  clearCachedNativeHome, hasCachedNativeHome, nativeChannelsHomeEnabled, nativeMoreEnabled, onNativeMore,
  presentNativeMore, readStartupNativeTabs, readStartupNativeTheme, saveStartupNativeTabs, saveStartupNativeTheme,
  updateNativeMorePalette, useSharedSessionReady,
} from './src/components/NativeChannelsHome'
import { NATIVE_MORE_TAB_INDEX } from './src/lib/compact-native-tab-navigation'
import { navigationTabIndex } from './src/lib/navigation-tabs'
import {
  clearNativeThemeMemory, recallNativeTabs, recallNativeTheme, rememberNativeTabs, rememberNativeTheme,
} from './src/lib/native-theme-memory'
import { NativeShellFrame } from './src/components/NativeShellFrame'
import { ADMIN_URL, APP_VARIANT, AUTH_CALLBACK_URL } from './src/app-variant'
import { CALL_JITSI_DOMAIN } from './src/config'
import { useNativeLocale } from './src/i18n/use-native-locale'
import { openShellExternalUrl } from './src/lib/call-external-url'
import { isConnectorAuthorizationUrl, openConnectorAuthorizationUrl } from './src/lib/connector-authorization'
import { startDevInspector } from './src/lib/dev-inspector'
import {
  createNativeExternalAuthDeliveryQueue,
  externalAuthErrorResult,
  externalAuthSessionCallbackUrl,
  flushNativeExternalAuthDelivery,
  isNativeAuthCallbackUrl,
} from './src/lib/external-auth-delivery'
import { bootDocumentUrl } from './src/lib/boot-marker'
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
import { useNativeMemoryWarning } from './src/lib/native-memory-warning'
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
  isFullScreenTaskRoute,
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
import { nativeTabTitles, tabIndexForSection, TABS } from './src/lib/tabs'
import { useDirectAndroidUpdate } from './src/lib/use-direct-android-update'
import { useAndroidStart } from './src/lib/use-android-start'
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
// Keep WebView and the document bootstrap out of a returning user's first frame.
function MobileAdminWebView(props: React.ComponentProps<typeof import('./src/components/MobileAdminWebView').MobileAdminWebView>) {
  const { MobileAdminWebView: Document } = require('./src/components/MobileAdminWebView') as typeof import('./src/components/MobileAdminWebView')
  return <Document {...props} />
}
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
  const [androidLaunch, setAndroidLaunch] = useState(returningToAndroid)
  const [initialStartupTabs] = useState(() => readStartupNativeTabs())
  const [index, setIndex] = useState(() => androidLaunch && initialStartupTabs
    ? Math.max(0, launchTab(initialStartupTabs, 'channels'))
    : tabIndexForSection(DEFAULT_LAST_KNOWN_SCREEN.section))
  const [navigationTabs, setNavigationTabs] = useState(() => initialStartupTabs ?? TABS)
  // Bridge messages and native reorder events can arrive before React commits the next render.
  const tabsRef = useRef(navigationTabs)
  const applyNavigationTabs = (tabs: typeof TABS) => {
    tabsRef.current = tabs
    setNavigationTabs(tabs)
  }
  const [currentPath, setCurrentPath] = useState<string | null>(null)
  // The shell's last-known picture of what the WebView is showing, built
  // entirely from `nessie:screen` messages (native-shell-message-handler.ts)
  // — never by matching `currentPath` against a copy of the admin's routing
  // table. `currentPath` above still tracks `nessie:route` for push-path
  // bookkeeping (boot recovery, notification/push registration), which is a
  // separate concern from tab selection and root-ness.
  const [lastKnownScreen, setLastKnownScreen] = useState<LastKnownScreen>(DEFAULT_LAST_KNOWN_SCREEN)
  const screenRef = useRef(DEFAULT_LAST_KNOWN_SCREEN)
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
  const [initialStartupTheme] = useState(() => readStartupNativeTheme())
  const [presentation, dispatchPresentation] = useReducer(
    reduceNativeShellPresentation,
    APP_VARIANT.chrome,
    (chrome) => {
      const base = nativeShellPresentationFor(chrome)
      return initialStartupTheme ? restoreNativeShellPresentation(base, initialStartupTheme) : base
    },
  )
  const presentationRef = useRef(presentation)
  presentationRef.current = presentation
  const [documentPalette] = useState(createDocumentPalette)
  const lastSavedThemeJsonRef = useRef<string | null>(
    initialStartupTheme ? JSON.stringify(initialStartupTheme) : null,
  )
  const [dismissCreationMenuVersion, dismissNativeMenus] = useReducer(
    (version: number) => version + 1,
    0,
  )
  const [nativeMoreOpen, setNativeMoreOpen] = useState(false)
  const [statusInkRevision, refreshStatusInk] = useReducer((revision: number) => revision + 1, 0)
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
  const sharedSessionReady = useSharedSessionReady()
  const teamPicker = useNativeTeamPicker(runScript)
  const morePalette = useMemo(() => nativeChatPalette(presentation, 0, nativeLocale), [presentation, nativeLocale])
  useEffect(() => {
    if (nativeMoreEnabled) updateNativeMorePalette(morePalette)
  }, [morePalette])
  const chatPreview = useNativeChatPreview(
    runScript, nativeLocale, refreshStatusInk, nativeFormFactor, teamPicker.request,
  )
  const nativeStack = chatPreview.stackActive()
  const nativeStackRef = useRef(nativeStack)
  nativeStackRef.current = nativeStack
  const pendingTabKey = useRef<(typeof TABS)[number]['key'] | null>(null)
  /** Where the page stood when it was sent on to a waiting tab. */
  const leavingPath = useRef<string | null>(null)
  /** What only the page can do, chosen while it was still loading: a row of a kept list, something new. */
  const pendingAsk = useRef<(() => void) | null>(null)
  /** The loaded document has said where it stands, so a tab or an address reaches its router. */
  const pageListens = useRef(false)
  const stackEndpoint = nativeChatCapabilities(nativeFormFactor).nativeStack ? chatApiOrigin ?? null : null
  const cachedHomeRequested = useRef(false)
  const [hasInitialCachedHome] = useState(() =>
    Boolean(nativeStack && nativeChannelsHomeEnabled && chatApiOrigin && hasCachedNativeHome()),
  )
  const [menuPainted, setMenuPainted] = useState(false)
  const launchChoice = useRef<string | undefined>(undefined)
  // Defer mounting the underlying WKWebView when a cached native menu is on disk
  // so WebKit process startup and JS bundle boot never contend with first paint
  // or the splash fade-out.
  const [webViewMounted, setWebViewMounted] = useState(!hasInitialCachedHome && !androidLaunch)
  const wakeWebView = useCallback((): void => {
    setWebViewMounted(true)
  }, [])
  const padStack = nativeStack && nativeFormFactor === 'ipad'
  const stackOverlay = nativeStack && chatPreview.webOverlay(
    presentation.creationSuspended && !teamPicker.open, presentation.webDialogOpen,
  )
  useEffect(() => {
    if (nativeStack) sendNativeStack({ t: 'overlay', open: stackOverlay })
  }, [nativeStack, stackOverlay])
  useEffect(() => {
    if (padStack) {
      sendNativeStack(nativeStackSections(
        navigationTabs, index, { section: lastKnownScreen.section, path: currentPath },
        presentation.attentionBadges, nativeCopy, presentation.creationOffersTicket, presentation.creationOffersProject,
      ))
    }
  }, [currentPath, index, lastKnownScreen.section, nativeCopy, navigationTabs, padStack,
    presentation.attentionBadges, presentation.creationOffersTicket, presentation.creationOffersProject])
  useEffect(() => {
    let active = true
    if (!initialStartupTheme) {
      void recallNativeTheme().then(message => {
        if (!active || !message || currentPathRef.current !== null) return
        if (!shouldAcceptPresentationMessage(
          presentationRef.current,
          message,
          { currentPath: currentPathRef.current },
        )) return
        const next = reduceNativeShellPresentation(presentationRef.current, message)
        if (next !== presentationRef.current) {
          presentationRef.current = next
          dispatchPresentation(message)
        }
      })
    }
    if (!initialStartupTabs && (nativeChannelsHomeEnabled || androidLaunch)) {
      void recallNativeTabs().then(tabs => {
        if (!active || !tabs || tabsRef.current !== TABS || currentPathRef.current) return
        applyNavigationTabs(tabs)
        if (androidLaunch) {
          const next = launchTab(tabs, pendingTabKey.current ?? 'channels')
          if (next >= 0) setIndex(next)
        }
      })
    }
    return () => { active = false }
  }, [androidLaunch, initialStartupTabs, initialStartupTheme])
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
  const connectionLost = bootRecovery.loadState === 'unavailable' || bootRecovery.loadState === 'retrying'
  /** Something the person pressed on a screen of the app waits for the page. */
  const [pageWanted, setPageWanted] = useState(false)
  // The iPhone's tabs are the app's own and go on without the page. That it cannot be reached is said
  // where it is missing: on a tab the page draws, or after a press only it can carry out.
  const tabsStand = nativeStack && nativeFormFactor !== 'ipad' && chatPreview.stackTop.bar
  const connectionRecoveryVisible = connectionLost && !tabsStand
  const pageMissing = connectionLost && tabsStand && (pageWanted || chatPreview.stackTop.kind === 'web')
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
    defer: chatPreview.deferPush,
  })

  const directStart = androidLaunch && !webViewMounted
  const wideAndroid = nativeFormFactor === 'tablet' || nativeFormFactor === 'large-phone-landscape'
  const start = useAndroidStart({
    enabled: directStart, origin: chatApiOrigin, push: pendingPushPath,
    tablet: wideAndroid, covered: nativeMoreOpen || teamPicker.open,
    acknowledge: address => {
      launchChoice.current = undefined
      return acknowledgePushPath(address)
    },
    rejected: () => {
      launchChoice.current = undefined
      rememberAndroidLaunch(false)
      setAndroidLaunch(false)
    },
    handoff: chatPreview.queueHandoff, wake: wakeWebView,
  })
  // Open the cached native Channels menu immediately on cold launch (both iPhone
  // and iPad) while keeping the WebView unmounted until after the splash fades out.
  useEffect(() => {
    if (cachedHomeRequested.current) return
    cachedHomeRequested.current = true
    if (hasInitialCachedHome && chatApiOrigin && currentPathRef.current === null) {
      sendNativeStack({ t: 'cachedHome', endpoint: chatApiOrigin })
    }
  }, [hasInitialCachedHome])

  // Leave a native push pending until its own owner paints. Hosted pushes retain the normal router handshake.
  useEffect(() => {
    if (!pendingPushPath || directStart) return
    cancelAndroidLaunch()
    setAndroidLaunch(false)
    launchChoice.current = undefined
    wakeWebView()
    if (nativeStackRef.current && currentPathRef.current === null) {
      sendNativeStack({ t: 'reset', clearCached: true })
    }
  }, [pendingPushPath, wakeWebView, directStart])

  // A delayed cached menu can still recover through the live native directory.
  // Restore is single-flight. Its own request and presentation deadlines bound recovery.
  useEffect(() => {
    const fallback = androidLaunchFallback(webViewMounted, androidLaunch, menuPainted, start.rotating, !!start.page)
    if (!fallback) return undefined
    const timer = setTimeout(fallback.native ? start.begin : wakeWebView, fallback.delay)
    return () => clearTimeout(timer)
  }, [webViewMounted, wakeWebView, androidLaunch, menuPainted, start.begin, start.page, start.rotating])

  // Orientation changes keep the WebView mounted. Re-publish the shell shape
  // so the hosted admin switches between the phone stack and fixed two-column
  // layout without relying on a reload.
  useEffect(() => {
    runScript(nativeShellInfoScript({
      channelsHome: nativeChannelsHomeEnabled, teamPicker: nativeTeamPickerAvailable,
      ...nativeChatCapabilities(nativeFormFactor),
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
    ? ADMIN_URL
    : bootDocumentUrl(adminDocumentUrl(ADMIN_URL, bootRecovery.reloadPath ?? '/'), bootRecovery.reloadNonce)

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

  const [pendingAndroidRegistration, setPendingAndroidRegistration] = useState(false)
  const requestPushRegistration = useCallback((): void => {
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
  }, [publishNativePushRegistration, sendNativePushRegistration])
  const ensureNativePushRegistration = (): void => {
    if (hasAndroidPages && !nativePushRegistration.current) setPendingAndroidRegistration(true)
    else requestPushRegistration()
  }
  // An Android permission dialog pauses Compose frame delivery. Let the page
  // acknowledge its first frame (or finish its web fallback) before asking.
  useEffect(() => {
    if (!pendingAndroidRegistration || !currentPath) return
    if (isAuthGateRoute(currentPath)) { setPendingAndroidRegistration(false); return }
    const waitForPage = isComposePage(currentPath, nativeFormFactor === 'tablet') && !chatPreview.active
    const timer = setTimeout(() => {
      setPendingAndroidRegistration(false)
      requestPushRegistration()
    }, waitForPage ? ANDROID_PAGE_HANDOFF_MS + 500 : 250)
    return () => clearTimeout(timer)
  }, [chatPreview.active, currentPath, nativeFormFactor, pendingAndroidRegistration, requestPushRegistration])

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
  useNativeMemoryWarning(runScript)

  const nativeActions = useMemo(() => createNativeWebviewActions(runScript), [runScript])
  const onScreenBarTransitionEnd = useCallback(() => dispatchScreenBar({ kind: 'transition-end' }), [])

  // A sign-in return the operating system opens the app with outside the
  // auth session: Android restarts the app behind Custom Tabs under memory
  // pressure, and the page still holds the sign-in it launched. The admin
  // drops a callback it has already completed, so a second copy of one the
  // session also returned is harmless.
  useEffect(() => {
    const receive = (url: string | null): void => {
      if (!url || belongsToPageConsent(url) || !(isNativeAuthCallbackUrl(url, AUTH_CALLBACK_URL)
        || isNativeAuthCallbackUrl(url, CONSENT_CALLBACK_URL) || parseNativeHostedLink(url, LINK_APP))) return
      externalAuthDeliveries.current.enqueue(url)
      wakeWebView()
      flushExternalAuthDelivery()
    }
    void Linking.getInitialURL().then(receive).catch(() => undefined)
    const subscription = Linking.addEventListener('url', ({ url }) => receive(url))
    return () => subscription.remove()
  }, [flushExternalAuthDelivery, wakeWebView])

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
    if (chatPreview.stackActive() && isNativeFileExportSource(event.nativeEvent.url, ADMIN_URL)) {
      // The navigation stack hears the page's layer changes and bars in the order they came.
      const layer = parseNativeStackMessage(msg)
      if (layer) {
        sendNativeStack(layer)
        return
      }
      const bar = msg?.type === 'nessie:screen-bar' ? parseScreenBarMessage(msg) : null
      if (bar?.layerKey) {
        const splitStack = nativeFormFactor === 'ipad' || nativeFormFactor === 'large-phone-landscape'
        const slots = !splitStack ? undefined
          : bar.layerKey === SHELL_LAYER_KEY ? PAD_LIST_BAR_SLOTS : PAD_DETAIL_BAR_SLOTS
        sendNativeStack({ t: 'bar', layerKey: bar.layerKey,
          bar: bar.bar ? nativeStackBar(bar.bar, display.windowWidth, slots) : null })
      }
    }
    if (typeof msg?.type === 'string' && msg.type.startsWith('nessie:voice-call-')) {
      if (!isNativeFileExportSource(event.nativeEvent.url, ADMIN_URL)) return
      if (msg.type === 'nessie:voice-call-observe') {
        const previousOwner = voicePage.current?.ownerKey
        voicePage.current = msg.ownerKey && msg.generation
          ? { ownerKey: msg.ownerKey, generation: msg.generation } : null
        const active = getActiveNativeVoiceCallState()
        const retiredOwner = previousOwner ?? active.ownerKey
        if (Platform.OS === 'android' && retiredOwner && retiredOwner !== voicePage.current?.ownerKey) {
          void endNativeVoiceCall(retiredOwner).catch(() => undefined)
        }
        publishVoiceState(active)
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
    const present = (message: NativeShellMessage): void => {
      const current = presentationRef.current
      const path = currentPathRef.current
      if (!documentPalette.accepts(current, message, path)) return
      const next = reduceNativeShellPresentation(current, message)
      if (next === current) return
      presentationRef.current = next
      dispatchPresentation(message)
      if (shouldPersistStartupTheme(current, next, message, {
        authGate: path !== null && isAuthGateRoute(path),
        currentPath: path,
      })) {
        const snapshot = startupThemeSnapshot(next)
        const serialized = JSON.stringify(snapshot)
        if (serialized !== lastSavedThemeJsonRef.current) {
          lastSavedThemeJsonRef.current = serialized
          rememberNativeTheme(snapshot)
          saveStartupNativeTheme(snapshot)
        }
      }
    }
    handleNativeShellMessage(msg, {
      tabs: tabsRef.current,
      setTabs: (tabs) => {
        rememberNativeTabs(tabs)
        saveStartupNativeTabs(tabs)
        applyNavigationTabs(tabs)
      },
      acknowledgeExternalAuthDelivery: (id) => externalAuthDeliveries.current.acknowledge(id),
      acknowledgePushPath,
      currentPathRef,
      dismissNativeMenus,
      dismissNotifications: () => void dismissNativeNotificationCards().catch(() => undefined),
      dispatchPresentation: present,
      ensureNativePushRegistration,
      flushExternalAuthDelivery,
      lastKnownScreen: screenRef.current,
      leavingPath: leavingPath.current,
      markBooted: bootRecovery.markBooted,
      noteEntryReady: bootRecovery.noteEntryReady,
      noteBackState: phoneBack.noteBackState,
      noteTransientMenu: active => {
        phoneBack.noteTransientMenu(active)
        if ((chatPreviewEnabled || hasAndroidPages || chatPreview.stackActive())
          && isNativeFileExportSource(event.nativeEvent.url, ADMIN_URL)) {
          chatPreview.setWebMenuOpen(active && !msg.nativePicker)
        }
      },
      openConnectorAuthorization: (url) => openConnectorAuthorizationUrl(
        url,
        (targetUrl) => Linking.openURL(targetUrl),
      ),
      openExternalUrl: (url) => openShellExternalUrl(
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
        const start = async () => {
          if (Platform.OS === 'android') {
            const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
            if (permission !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Microphone permission denied')
          }
          const current = voicePage.current
          if (current?.ownerKey !== page.ownerKey || current.generation !== page.generation) return
          await startNativeVoiceCall({ ...provisioning, ownerKey: page.ownerKey, generation: page.generation })
        }
        void start().catch(() => {
          // A late rejection belongs only to the document that placed this call.
          const state = nativeVoiceStartRefused(page.ownerKey, getActiveNativeVoiceCallState())
          runScript(nativeVoiceCallStateScript(state, page, new URL(ADMIN_URL).origin))
        })
      },
      screenActiveRef,
      setCurrentPath: (path) => {
        setCurrentPath(path)
        setPageWanted(false)
        pageListens.current = true
        leavingPath.current = null
        if (path && path !== '/channels') { cancelAndroidLaunch(); setAndroidLaunch(false) }
        if (path === '/channels' || isAuthGateRoute(path)) rememberAndroidLaunch(!isAuthGateRoute(path))
        const launchTarget = launchDestination(path, pendingPushPath, launchChoice.current)
        launchChoice.current = undefined
        if (launchTarget) navigateTo(launchTarget)
        if (isAuthGateRoute(path)) {
          pendingTabKey.current = null
          pendingAsk.current = null
          present({ type: 'nessie:attention', badges: {} })
          teamPicker.forget()
          lastSavedThemeJsonRef.current = null
          documentPalette.takeRefused().forEach(present)
          chatPreview.queueHandoff()
          clearCachedNativeHome()
          clearNativeThemeMemory()
          if (nativeStackRef.current) sendNativeStack({ t: 'reset', clearCached: true })
          return
        }
        const queuedTab = pendingTabKey.current
        if (queuedTab !== null) {
          pendingTabKey.current = null
          const next = launchTab(tabsRef.current, queuedTab, pendingPushPath)
          if (next >= 0) {
            if (nativeStackRef.current) sendNativeStack(nativeStackTab(tabsRef.current[next], false, stackEndpoint))
            changeTabIndex(next)
            leavingPath.current = path
          }
        }
        const queuedAsk = pendingAsk.current
        pendingAsk.current = null
        queuedAsk?.()
      },
      setIndex,
      setLastKnownScreen: screen => {
        screenRef.current = screen
        setLastKnownScreen(screen)
      },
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
      saveStartupNativeTabs(next)
      applyNavigationTabs(next)
      setIndex(Math.max(0, next.findIndex(tab => tab.key === current)))
    },
  }
  useEffect(() => onNativeMore(event => {
    if (event.type === 'select') moreActions.current?.select(event.id)
    else if (event.type === 'order') moreActions.current?.order(event.ids)
    else setNativeMoreOpen(event.visible)
  }), [])

  const onIndexChange = (next: number): void => {
    chatPreview.queueHandoff()
    setPageWanted(false)
    if (!IS_IPAD) display.forgetKeyboard()
    const destination = returningTab(tabsRef.current[next]?.key)
    if (directStart && destination) {
      cancelAndroidLaunch()
      launchChoice.current = undefined
      start.open(destination)
      setIndex(next)
      return
    }
    cancelAndroidLaunch()
    setAndroidLaunch(false)
    // The stack shows the tab at once either way; a page that is loading is told when it can hear it.
    if (currentPathRef.current === null || (stackEndpoint && !pageListens.current)) {
      launchChoice.current = undefined
      wakeWebView()
      pendingTabKey.current = tabsRef.current[next]?.key ?? null
      pendingAsk.current = null
      if (stackEndpoint) sendNativeStack(nativeStackTab(tabsRef.current[next], false, stackEndpoint))
      setIndex(next)
      return
    }
    // A tab the person chose replaces the stack; the one they are on returns it to its list.
    if (nativeStack) sendNativeStack(nativeStackTab(navigationTabs[next], next === index, stackEndpoint))
    changeTabIndex(next)
  }
  const changeTabIndex = (next: number): void => applyNativeTabIndexChange({
    tabs: tabsRef.current,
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

  // A full-screen task has no tab bar over it, so its page reaches the floor.
  const barHidden = currentPath !== null && isFullScreenTaskRoute(currentPath, display.tablet)
  // An iPad has no tab bar over the stack; its screens end at the window's own floor.
  const landscapeRail = nativeFormFactor === 'large-phone-landscape' && sideTabs
  const stackBottom = display.keyboardOpen || padStack || landscapeRail || barHidden
    ? 0 : getIphoneTabBarHostHeight(display.insets.bottom)
  /** Something only the page can do. One that is loading is asked when it can hear it: the last wish counts. */
  const askPage = (ask: () => void): void => {
    wakeWebView()
    if (pageListens.current) ask()
    else {
      pendingAsk.current = ask
      setPageWanted(true)
    }
  }
  const createInPage = (value: string): void => askPage(() => nativeActions.createInStartedPage(value))
  /** What the stack's own screens, and the iPad's own column, ask of the shell. */
  const onStackShell = (id: string, value: string): void => {
    if (id === 'wake-web') {
      wakeWebView()
      setPageWanted(true)
      return
    }
    if (id === 'team-picker') {
      wakeWebView()
      teamPicker.request()
    } else if (id === 'open') {
      askPage(() => navigateTo(value))
    } else if (id === 'section') {
      wakeWebView()
      const next = navigationTabs.findIndex(tab => tab.key === value)
      // The section the page already stands in only shows its list again; nothing navigates.
      const standing = navigationTabs[navigationTabIndex(navigationTabs, lastKnownScreen.section, currentPath)]?.key
      if (next >= 0 && !(next === index && standing === value)) onIndexChange(next)
    } else if (id === 'create' && (isNativeCreationAction(value) || value.startsWith('channel:'))) {
      createInPage(value)
    }
  }
  // A hosted tab can take several seconds to produce its first document. Leave the dock
  // interactive so the last selection still wins, without exposing the previous team's data.
  const loadingTab = hasAndroidPages && webViewMounted && !androidLaunch && !currentPath
    && !connectionRecoveryVisible && !chatPreview.active && pendingTabKey.current !== null
    ? nativeTabTitles(nativeCopy.tabs, navigationTabs).find(tab => tab.key === pendingTabKey.current) : undefined
  const showAndroidLaunch = androidLaunch && (!currentPath || currentPath === '/channels')
    && (!pendingPushPath || directStart) && !connectionRecoveryVisible && !chatPreview.active
  useEffect(() => {
    if (!androidLaunch) return
    if (chatPreview.active) { setAndroidLaunch(false); return }
    const release = () => {
      launchChoice.current = undefined
      cancelAndroidLaunch()
      setAndroidLaunch(false)
    }
    if (connectionRecoveryVisible) { release(); return }
    const timeout = androidLaunchTimeout(webViewMounted, currentPath)
    if (timeout == null) return
    const timer = setTimeout(release, timeout)
    return () => clearTimeout(timer)
  }, [androidLaunch, chatPreview.active, connectionRecoveryVisible, currentPath, webViewMounted])
  return (
    <>
    <NativeShellFrame nativeChatActive={chatPreview.active} stableChatFrame={chatPreview.stableFrame}
      cachedHomeExpected={hasInitialCachedHome && !pendingPushPath}
      hideHostedAccessibility={hasAndroidPages && chatPreview.coversWeb}
      nativeStack={nativeStack ? {
        top: chatPreview.stackTop,
        render: (theme, creationClearance) => chatPreview.renderStack(
          theme, stackBottom, creationClearance, onStackShell,
        ),
      } : undefined}
      recovery={connectionRecoveryVisible || pageMissing ? (
        <NativeConnectionRecovery copy={nativeCopy.connection} onRetry={bootRecovery.fullRefreshWebView}
          presentation={presentation} retrying={bootRecovery.loadState === 'retrying'} />
      ) : null}
      recoveryInset={pageMissing
        ? { top: insets.top + iphoneNavigationBarHeight(Platform.Version), bottom: stackBottom } : undefined}
      onMore={hasAndroidPages ? () => setNativeMoreOpen(true) : nativeMoreEnabled ? () => presentNativeMore(
        navigationTabs, index, NATIVE_MORE_TAB_INDEX, morePalette,
      ) : undefined}
      renderNativeHome={loadingTab ? theme => (
        <AndroidPage owner="loading-tab" column={JSON.stringify({ model: { title: loadingTab.title } })}
          palette={nativeChatPalette(theme, androidComposeClearance(display.insets.bottom, sideTabs), nativeLocale)}
          onAction={() => undefined} />
      ) : showAndroidLaunch ? theme => (
        <>
          {[start.page?.parent, start.page].map(entry => {
            if (!entry) return null
            const presented = start.visible && entry.owner === start.page?.owner
            return <AndroidPage key={entry.owner} owner={entry.owner}
              presented={presented}
              pointerEvents={presented ? 'auto' : 'none'}
              importantForAccessibility={presented ? 'auto' : 'no-hide-descendants'}
              palette={{
                ...nativeChatPalette(theme, display.androidKeyboardOpen ? 0
                  : androidComposeClearance(display.insets.bottom, sideTabs), nativeLocale),
                channelsWidth: String(androidPageColumns(entry.address,
                  wideAndroid ? display.windowWidth : 0).channelsWidth),
                waitForDirectory: String(entry.address === '/channels'),
                sheet: String(!!start.page?.parent && entry.owner === start.page.owner),
                returningMenu: returningMenu(entry.address) ?? '',
                restoring: 'true',
                menuTitle: nativeTabTitles(nativeCopy.tabs, navigationTabs)
                  .find(tab => tab.key === returningMenu(entry.address))?.title ?? '',
              }}
              onAction={({ nativeEvent }) => start.receive(nativeEvent)} />
          })}
          {start.showCache && <AndroidPage key="android-cached-home" owner="" palette={nativeChatPalette(theme,
            androidComposeClearance(display.insets.bottom, sideTabs), nativeLocale)}
            onAction={({ nativeEvent }) => {
              if (nativeEvent.id === 'ready') setMenuPainted(true)
              if (nativeEvent.id === 'wake-web') {
                launchChoice.current = undefined
                if (!directStart) wakeWebView()
              }
              if (nativeEvent.id === 'unavailable') { setAndroidLaunch(false); wakeWebView() }
              if (nativeEvent.id !== 'navigate' || pendingPushPath) return
              pendingTabKey.current = null
              const current = currentPathRef.current
              if (current === null) {
                launchChoice.current = nativeEvent.value
                if (directStart) start.open(nativeEvent.value)
                else wakeWebView()
              } else {
                // A route can arrive while the first Compose owner is still waiting for its grant.
                const target = launchDestination(current, pendingPushPath, nativeEvent.value)
                if (target) navigateTo(target)
              }
            }} />}
        </>
      ) : !nativeStack && chatPreview.homeShowing
        && (!presentation.creationSuspended || chatPreview.nativeSheetOpen)
        && !connectionRecoveryVisible
        && navigationTabs[index]?.key === 'channels' ? (theme, creationClearance) => chatPreview.renderHome(theme,
        display.keyboardOpen ? 0 : getIphoneTabBarHostHeight(display.insets.bottom), creationClearance) : null}
      nativeChannelsRoot={chatPreview.nativeChannelsRoot}
      statusInkRevision={statusInkRevision}
      creationOverlayOpen={nativeMoreOpen || teamPicker.open || chatPreview.overlayOpen}
      renderNativeChat={(theme, stack, header) => chatPreview.render(
        display.keyboardOpen || display.androidKeyboardOpen ? 0 : Platform.OS === 'android'
          ? androidComposeClearance(display.insets.bottom, sideTabs || barHidden)
          : barHidden ? 0 : getIphoneTabBarHostHeight(display.insets.bottom),
        theme, stack, header, nativeMoreOpen || teamPicker.open,
      )}
      renderNativeSheets={chatPreview.renderSheets}
      navigationTabs={navigationTabs} blurTargetRef={blurTargetRef} currentPath={currentPath}
      connectionRecoveryVisible={connectionRecoveryVisible}
      dismissCreationMenuVersion={dismissCreationMenuVersion} display={display}
      index={androidPageTab(navigationTabs, index,
        start.page?.parent?.address ?? start.page?.address ?? chatPreview.androidAddress)}
      entryReady={bootRecovery.entryReady}
      initialLoadPending={bootRecovery.initialLoadPending}
      launchMenuPending={showAndroidLaunch && !menuPainted && !start.visible}
      lastKnownScreen={lastKnownScreen} nativeActions={nativeActions} nativeCopy={nativeCopy}
      onCreate={nativeStack ? createInPage : nativeActions.createFromNativeMenu}
      onIndexChange={onIndexChange} onScreenBarTransitionEnd={onScreenBarTransitionEnd}
      onSplashHidden={directStart ? start.begin : wakeWebView}
      presentation={presentation} runScript={runScript} screenBarState={screenBarState}>
        {webViewMounted && !start.rotating ? (
        <MobileAdminWebView chatActive={nativeStack
          ? chatPreview.stackTop.kind !== 'web' && chatPreview.stackTop.kind !== 'none' : chatPreview.coversWeb}
          nativeStack={nativeStack}
          appIcon={appIcon}
          backgroundColor={presentation.background}
          bottomInset={insets.bottom}
          formFactor={nativeFormFactor}
          sideTabs={sideTabs}
          initialPushPathResolved={sharedSessionReady && initialPushPathResolved}
          nativeAppForeground={nativeAppForeground}
          onCacheFailure={bootRecovery.noteLoadFailure}
          onCachePreparing={bootRecovery.noteDocumentPreparing}
          onError={(event) => {
            if (!isCancelledNativeLoad(event.nativeEvent.code)) {
              reportMobileFault('webview_boot_exhausted', new Error(event.nativeEvent.description))
              bootRecovery.noteLoadFailure()
            }
          }}
          onHttpError={(event) => {
            const status = event.nativeEvent.statusCode
            if (status >= 500 && status < 600) reportMobileFault('webview_http_failed', undefined, status)
            if (isMainDocumentHttpError(event.nativeEvent.url, loadingUrl.current)) bootRecovery.noteLoadFailure()
          }}
          onLoadEnd={() => {
            teamPicker.documentReady(loadingUrl.current ?? sourceUri)
            chatPreview.documentReady(loadingUrl.current ?? sourceUri)
            void kelpie.loaded(loadingUrl.current ?? sourceUri).catch(() => undefined)
            flushExternalAuthDelivery(); bootRecovery.noteLoadEnd()
          }}
          onLoadStart={(url) => {
            pageListens.current = false
            documentPalette.documentStarted()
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
          onContentProcessDidTerminate={() => {
            pageListens.current = false
            teamPicker.retire()
            kelpie.retire()
            bootRecovery.remountWebView()
          }}
          onRenderProcessGone={({ nativeEvent }) => {
            teamPicker.retire()
            if (nativeEvent.didCrash) reportMobileFault('webview_renderer_crash')
            kelpie.retire()
            bootRecovery.remountWebView()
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
        ) : null}
    </NativeShellFrame>
    {hasAndroidPages && nativeMoreOpen && <AndroidPage owner="more"
      palette={nativeChatPalette(presentation, 0, nativeLocale)} column={JSON.stringify({ model: {
        routes: navigationTabs.map(({ key, title }) => ({ key, title })), barCount: NATIVE_MORE_TAB_INDEX, index,
      } })} onAction={({ nativeEvent }) => {
        if (nativeEvent.id === 'order') {
          const order: string[] = JSON.parse(nativeEvent.value)
          if (order.length === navigationTabs.length && navigationTabs.every(tab => order.includes(tab.key))) {
            moreActions.current?.order(order)
          }
        } else {
          setNativeMoreOpen(false)
          if (nativeEvent.id === 'select') moreActions.current?.select(nativeEvent.value)
        }
      }} />}
    {teamPicker.render(presentation, nativeLocale)}
    <DictationPaletteProvider palette={presentation.chatColors}>
      <NativeDictation />
    </DictationPaletteProvider>
    </>
  )
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <Shell />
    </SafeAreaProvider>
  )
}
