import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import {
  Alert,
  AppState,
  Dimensions,
  Linking,
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native'
import * as Application from 'expo-application'
import { BlurTargetView } from 'expo-blur'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { StatusBar } from 'expo-status-bar'
import * as ScreenOrientation from 'expo-screen-orientation'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import WebView from 'react-native-webview'
import type { ShouldStartLoadRequest, WebViewMessageEvent } from 'react-native-webview/lib/WebViewTypes'
import {
  ADMIN_URL,
  CALL_JITSI_DOMAIN,
  DIRECT_ANDROID_UPDATE_MANIFEST_URL,
  RELEASE_CHANNEL,
} from './src/config'
import {
  DIRECT_ANDROID_UPDATE_PREFERENCE_KEY,
  findDirectAndroidUpdate,
  parseDirectAndroidUpdatePreference,
  remindAboutDirectAndroidUpdateLater,
  skipDirectAndroidUpdate,
} from './src/lib/direct-android-updater'
import { startDevInspector } from './src/lib/dev-inspector'
import {
  dismissNativeNotificationCards,
  getNativePushRegistration,
  reconcileNativeAttentionPresentation,
  subscribeToCallPushCancellation,
  subscribeToPushTokenChanges,
  type NativePushRegistration,
} from './src/lib/push-notifications'
import { useNativePushNavigation } from './src/lib/native-push-navigation'
import { useNativeBootRecovery } from './src/lib/use-native-boot-recovery'
import { useNativePhoneBack } from './src/lib/use-native-phone-back'
import { useIosKeyboardOverlap } from './src/lib/ios-keyboard-overlap'
import { useAndroidKeyboardOpen } from './src/lib/android-keyboard'
import { shouldInstallNativeBackHandler } from './src/lib/native-phone-navigation'
import { applyNativeTabIndexChange } from './src/lib/native-tab-index-change'
import {
  createNativePushSurfaceClientId,
  nativeAppForegroundScript,
  nativeAndroidDockClearanceScript,
  nativeListColumnClearanceScript,
  nativePhoneTabBarClearanceScript,
  nativePushPathScript,
  nativeShellInfoScript,
  wrapNativeWebViewScript,
} from './src/lib/native-shell'
import type { NativeShellMessage } from './src/lib/native-shell-message'
import { isDark } from './src/lib/webview-inject'
import { statusBarStyleForNativeBackdrop } from './src/lib/status-bar'
import { openAllowedCallExternalUrl, webViewNavigationDisposition } from './src/lib/call-external-url'
import { openConnectorAuthorizationUrl } from './src/lib/connector-authorization'
import { triggerHaptic } from './src/lib/haptics'
import { handleNativeShellMessage } from './src/lib/native-shell-message-handler'
import {
  addNativeVoiceCallStateListener,
  endNativeVoiceCall,
  getActiveNativeVoiceCallState,
  isNativeVoiceCallAvailable,
  setNativeVoiceCallMuted,
  startNativeVoiceCall,
} from './modules/nessie-voice-call'
import { nativeVoiceCallStateScript } from './src/lib/native-voice-call'
import {
  getAppIcon,
  isAppIconSwitchAvailable,
  setAppIcon,
  type AppIconVariant,
} from './modules/nessie-app-icon'
import { nativeAppIconScript } from './src/lib/native-app-icon'
import { setNativeFullScreen } from './modules/nessie-immersive'
import { isLandscape, supportsLargeDisplayRotation } from './src/lib/phone-orientation'
import {
  createIpadNativeChromeTheme,
  getIpadChromeTop,
  getIpadWindowedLeadingControlsClearance,
  isIpadWindowed,
  withOpacity,
} from './src/lib/ipad-native-chrome'
import {
  androidDockContentClearance,
  androidDockGeometry,
  androidDockShowing,
} from './src/lib/android-tablet-dock'
import { NATIVE_CREATION_LANE_CLEARANCE, nativeCreationSheetPalette } from './src/lib/native-creation-menu'
import { AndroidTabletTabBar } from './src/components/AndroidTabletTabBar'
import { IpadNativeChrome } from './src/components/IpadNativeChrome'
import { MobileAdminWebView } from './src/components/MobileAdminWebView'
import { NativeCreationMenu } from './src/components/NativeCreationMenu'
import {
  NativePhoneConversationMenuChrome,
} from './src/components/NativePhoneConversationMenuChrome'
import { IphoneNativeTabBar } from './src/components/IphoneNativeTabBar'
import { NativePhoneNavBar } from './src/components/NativePhoneNavBar'
import { completeExternalAuth } from './src/lib/external-auth-session'
import {
  createNativeExternalAuthDeliveryQueue,
  flushNativeExternalAuthDelivery,
} from './src/lib/external-auth-delivery'
import { createNativeWebviewActions } from './src/lib/native-webview-actions'
import {
  DEFAULT_NATIVE_SHELL_PRESENTATION,
  reduceNativeShellPresentation,
} from './src/components/native-shell-presentation'
import { useNativeFocusChrome } from './src/lib/use-native-focus-chrome'
import { requestNativeAvatarRefresh } from './src/lib/native-avatar-source'
import {
  createNativeTabNavigationState,
  DEFAULT_LAST_KNOWN_SCREEN,
  getNativePhoneHeaderHeight,
  getNativeWebviewFrameInsets,
  isAuthGateRoute,
  isFullScreenTaskRoute,
  type LastKnownScreen,
  shouldShowNativePhoneNavBar,
  shouldShowNativePhoneRootLanes,
} from './src/lib/native-shell-layout'
import { tabIndexForSection } from './src/lib/tabs'
import {
  isNativeLocale,
  nativeCopyFor,
  NATIVE_LOCALE_STORAGE_KEY,
  readNativeLocale,
  type NativeCopy,
  type NativeLocale,
  NativeCopyProvider,
} from './src/i18n/native'
import {
  currentNativeScreenBar,
  DEFAULT_NATIVE_SCREEN_BAR_STATE,
  reduceNativeScreenBar,
} from './src/lib/native-screen-bar-state'
const IS_IPAD = Platform.OS === 'ios' && Platform.isPad
const IS_ANDROID = Platform.OS === 'android'
const NATIVE_PUSH_TOKEN_EVENT = 'nessie:native-push-token'
// The iPad's creation lane is its list column, inset from the column's own
// edges exactly as the phone's is from the screen's.
const IPAD_NATIVE_CREATION_LANE_INSET = 16

const checkForDirectAndroidUpdate = async (copy: NativeCopy): Promise<void> => {
  if (!IS_ANDROID || RELEASE_CHANNEL !== 'direct') return
  const currentVersionCode = Number(Application.nativeBuildVersion)
  const storedPreference = await AsyncStorage
    .getItem(DIRECT_ANDROID_UPDATE_PREFERENCE_KEY)
    .catch(() => null)
  const update = await findDirectAndroidUpdate({
    channel: RELEASE_CHANNEL,
    currentVersionCode,
    fetchRelease: fetch,
    manifestUrl: DIRECT_ANDROID_UPDATE_MANIFEST_URL,
    now: Date.now(),
    preference: parseDirectAndroidUpdatePreference(storedPreference),
  })
  if (!update) return

  Alert.alert(
    copy.updates.title,
    copy.updates.ready.replace('{version}', update.version),
    [
      {
        text: copy.updates.skip,
        onPress: () => {
          void AsyncStorage.setItem(
            DIRECT_ANDROID_UPDATE_PREFERENCE_KEY,
            JSON.stringify(skipDirectAndroidUpdate(update.versionCode)),
          )
        },
      },
      {
        text: copy.updates.remindTomorrow,
        onPress: () => {
          void AsyncStorage.setItem(
            DIRECT_ANDROID_UPDATE_PREFERENCE_KEY,
            JSON.stringify(remindAboutDirectAndroidUpdateLater(update.versionCode, Date.now())),
          )
        },
      },
      {
        text: copy.updates.update,
        onPress: () => {
          // Android owns the package-installer confirmation. Opening the
          // signed APK URL is the furthest an ordinary app can safely go.
          void Linking.openURL(update.url).catch(() => undefined)
        },
      },
    ],
  )
}

const Shell = (): React.JSX.Element => {
  const [nativeLocale, setNativeLocale] = useState<NativeLocale>('en-GB')
  const [nativeLocaleReady, setNativeLocaleReady] = useState(false)
  const hasReceivedNativeLocale = useRef(false)
  const nativeCopy = nativeCopyFor(nativeLocale)
  const webRef = useRef<WebView>(null)
  const blurTargetRef = useRef<View>(null)
  const insets = useSafeAreaInsets()
  const { height: windowHeight, width: windowWidth } = useWindowDimensions()
  // The physical screen changes when a foldable opens or closes. Window size
  // alone would mistake a split-screen tablet for a phone.
  const screenDimensions = Dimensions.get('screen')
  const displayCanRotate = supportsLargeDisplayRotation({
    height: screenDimensions.height,
    isPad: IS_IPAD,
    width: screenDimensions.width,
  })
  const largePhoneLandscape = Platform.OS === 'ios' && !IS_IPAD && displayCanRotate && isLandscape({
    height: windowHeight,
    width: windowWidth,
  })
  const nativeFormFactor = IS_IPAD ? 'ipad' : largePhoneLandscape ? 'large-phone-landscape' : 'phone'
  // Android's own orientation question, asked of the window rather than the
  // screen so a split-screen or freeform host is answered honestly. It is a
  // separate flag from `largePhoneLandscape`, which gates the iOS two-column
  // lane only: here the window shape decides how much height the dock spends.
  const androidLandscape = IS_ANDROID && isLandscape({
    height: windowHeight,
    width: windowWidth,
  })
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
  const screenBar = currentNativeScreenBar(screenBarState)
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
  // Focus mode is monochrome, and the native header and tab bar are chrome the
  // page no longer draws, so they take that palette here rather than reading
  // it back out of the document -- travelling to it on the page's own 300ms
  // curve instead of snapping ahead of the surface behind them.
  const focusedPresentation = useNativeFocusChrome(presentation)
  const {
    accent,
    attentionBadges,
    background: bg,
    chromeSurface: ipadChromeSurface,
    inactive,
    listColumn,
    nativeAccount,
    phoneHeaderSurface,
    phoneHeaderText,
    phoneOnAccent,
    statusBarStyle,
    strongAccent,
    toolbarState,
    teamAvatarRevision,
    teamAvatarUrl: nativeTeamAvatarUrl,
    teamName: ipadTeamName,
  } = focusedPresentation
  const creationSheet = nativeCreationSheetPalette(focusedPresentation)
  const currentPathRef = useRef<string | null>(null)
  const pushSurfaceClientId = useRef(createNativePushSurfaceClientId())
  const nativeAppForeground = useRef(AppState.currentState === 'active')
  const nativePushRegistration = useRef<NativePushRegistration | null>(null)
  const nativePushRegistrationPromise = useRef<Promise<NativePushRegistration | null> | null>(null)
  const externalAuthDeliveries = useRef(createNativeExternalAuthDeliveryQueue())

  useEffect(() => {
    void readNativeLocale().then((locale) => {
      if (!hasReceivedNativeLocale.current) setNativeLocale(locale)
      setNativeLocaleReady(true)
    })
  }, [])

  const runScript = useCallback((script: string): void => {
    webRef.current?.injectJavaScript(wrapNativeWebViewScript(script))
  }, [])

  // The call is native and survives a JS reload; the event stream does not.
  // Republishing the live state on every load is what stops a reload leaving
  // the admin blind while a call is running.
  useEffect(() => {
    if (!isNativeVoiceCallAvailable()) return undefined
    runScript(nativeVoiceCallStateScript(getActiveNativeVoiceCallState()))
    const subscription = addNativeVoiceCallStateListener((state) => {
      runScript(nativeVoiceCallStateScript(state))
    })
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
    flushNativeExternalAuthDelivery(externalAuthDeliveries.current, runScript)
  }, [runScript])

  useEffect(() => {
    if (IS_IPAD) return
    // Reapply the native lock when a foldable switches between cover and inner display.
    const orientation = displayCanRotate
      ? ScreenOrientation.unlockAsync()
      : ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
    void orientation.catch(() => undefined)
  }, [displayCanRotate])

  // Android draws Nessie over the whole screen — no status bar across the top,
  // no system taskbar across the bottom — rather than merely under them. The
  // screen's shape is the signal to ask again: Android forgets a hidden-bars
  // request across a configuration change, which is exactly when these numbers
  // move, and it forgets it again on the way back from the background.
  const androidScreenShape = IS_ANDROID ? `${windowWidth}x${windowHeight}` : ''
  useEffect(() => {
    if (androidScreenShape === '') return undefined
    setNativeFullScreen(true)
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') setNativeFullScreen(true)
    })
    return () => subscription.remove()
  }, [androidScreenShape])

  const keyboardOverlap = useIosKeyboardOverlap(windowWidth, windowHeight)
  const keyboardOpen = keyboardOverlap > 0
  const androidKeyboardOpen = useAndroidKeyboardOpen()

  useEffect(() => {
    if (IS_IPAD || Platform.OS !== 'ios') return
    runScript(nativePhoneTabBarClearanceScript(insets.bottom, keyboardOpen))
  }, [insets.bottom, keyboardOpen, runScript])

  const bootRecovery = useNativeBootRecovery(currentPathRef)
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
      const url = new URL(bootRecovery.reloadPath ?? '/', ADMIN_URL)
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

  // A direct APK can ask Android's package installer to replace it; store
  // builds are intentionally excluded by the build-time release channel.
  useEffect(() => {
    if (!nativeLocaleReady) return
    void checkForDirectAndroidUpdate(nativeCopy)
  }, [nativeCopy, nativeLocaleReady])

  useEffect(
    () => subscribeToPushTokenChanges(publishNativePushRegistration),
    [publishNativePushRegistration],
  )

  useEffect(() => subscribeToCallPushCancellation(), [])

  // An upload in the WebView bumps the revision without changing the URL.
  useEffect(() => {
    if (teamAvatarRevision > 0) requestNativeAvatarRefresh()
  }, [teamAvatarRevision])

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

  const nativeActions = createNativeWebviewActions(runScript)

  const runExternalAuth = async (authorizeUrl: string, state?: string): Promise<void> => {
    const terminal = await completeExternalAuth(authorizeUrl, state)
    externalAuthDeliveries.current.enqueue(terminal.callbackUrl)
    flushExternalAuthDelivery()
  }

  const onMessage = (event: WebViewMessageEvent): void => {
    let msg: NativeShellMessage
    try {
      msg = JSON.parse(event.nativeEvent.data)
    } catch {
      return
    }
    if (msg.type === 'nessie:account' || msg.type === 'nessie:locale') {
      const language = (msg as { language?: unknown }).language
      if (isNativeLocale(language)) {
        hasReceivedNativeLocale.current = true
        setNativeLocale(language)
        setNativeLocaleReady(true)
        void AsyncStorage.setItem(NATIVE_LOCALE_STORAGE_KEY, language).catch(() => undefined)
      }
    }
    if (msg.type === 'nessie:full-refresh') {
      bootRecovery.fullRefreshWebView()
      return
    }
    handleNativeShellMessage(msg, {
      acknowledgeExternalAuthDelivery: (id) => externalAuthDeliveries.current.acknowledge(id),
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
      runExternalAuth,
      runScript,
      setAppIcon: changeAppIcon,
      setNativeVoiceCallMuted: (muted) => void setNativeVoiceCallMuted(muted).catch(() => undefined),
      startNativeVoiceCall: (provisioning) => void startNativeVoiceCall(provisioning)
        .catch(() => undefined),
      screenActiveRef,
      setCurrentPath,
      setIndex,
      setLastKnownScreen,
      setScreenBar: (bar) => { if (bar) dispatchScreenBar({ bar, kind: 'bar' }) },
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

  // Hide the tab bar until we know the user is past the login/bootstrap gate.
  const pastAuthGate = currentPath != null && !isAuthGateRoute(currentPath)
  const showBar = pastAuthGate && !isFullScreenTaskRoute(currentPath)
  const isTabRoot = lastKnownScreen.type === 'root'
  // The band and its contents are two decisions, not one. On iOS the band is
  // always drawn past the auth gate — that constant is what keeps the WebView
  // frame still while the stack animates — while the team and account lanes
  // follow the admin's published descriptor for the layer showing.
  const nativePhoneBarInput = {
    isIpad: IS_IPAD,
    isTabRoot,
    largePhoneLandscape,
    pastAuthGate,
    platform: Platform.OS,
    screenBar,
    showBar,
  }
  const showNativePhoneNavBar = shouldShowNativePhoneNavBar(nativePhoneBarInput)
  const showNativePhoneRootLanes = shouldShowNativePhoneRootLanes(nativePhoneBarInput)
  // A web dialog covering the page takes the floating control away: over a
  // dialog it hides the dialog's own fields and acts on a list nobody sees.
  const showNativePhoneCreationActions = showNativePhoneRootLanes
    && isTabRoot
    && lastKnownScreen.section === 'channels'
    && !focusedPresentation.creationSuspended
  // The iPad keeps its list column pinned beside the conversation, so the same
  // creation control belongs to that column rather than to the window. Which
  // section the column belongs to is the column's own answer (`nessie:list-column`),
  // not the screen's: the reader may be standing in a conversation while the
  // channels list is still the column beside it.
  const ipadCreationColumn = IS_IPAD && showBar && listColumn?.section === 'channels'
    ? listColumn
    : null

  // The dock floats over a WebView that runs to the bottom of the window, so
  // this one value is every bottom clearance the page gets — and it is zero on
  // a route that draws no dock.
  const androidDockClearance = androidDockContentClearance({
    bottomInset: insets.bottom,
    dockShowing: IS_ANDROID && androidDockShowing({
      keyboardOpen: androidKeyboardOpen,
      showBar,
    }),
    landscape: androidLandscape,
  })
  useEffect(() => {
    if (!IS_ANDROID) return
    runScript(nativeAndroidDockClearanceScript(androidDockClearance))
  }, [androidDockClearance, runScript])

  // Hold the column's last row clear of the control floating over it.
  useEffect(() => {
    if (!IS_IPAD) return
    runScript(nativeListColumnClearanceScript(ipadCreationColumn ? NATIVE_CREATION_LANE_CLEARANCE : 0))
  }, [ipadCreationColumn, runScript])

  // The native frame owns all unsafe edges. In particular, a phone tab root is
  // not always a direct aside/main child in the web DOM, so relying on injected
  // CSS can leave its first row beneath the status bar.
  const ipadChromeTop = getIpadChromeTop(insets.top)
  const ipadLeadingControlsClearance = getIpadWindowedLeadingControlsClearance(
    IS_IPAD && isIpadWindowed({
      screenHeight: screenDimensions.height,
      screenWidth: screenDimensions.width,
      windowHeight,
      windowWidth,
    }),
  )
  const webviewInsets = getNativeWebviewFrameInsets({
    ipadChromeTop,
    isIpad: IS_IPAD,
    platform: Platform.OS,
    safeArea: insets,
    nativePhoneHeaderHeight: getNativePhoneHeaderHeight(largePhoneLandscape),
    showNativePhoneNavBar,
    showTabBar: showBar,
  })
  // The frame ends at the keyboard's top edge (src/lib/keyboard-overlap.ts), so
  // WebKit has nothing to pan and the page keeps its header and history.
  const webviewLayerStyle = {
    ...styles.webviewLayer,
    top: webviewInsets.top,
    bottom: Math.max(webviewInsets.bottom, keyboardOverlap),
  }
  const ipadChromeTheme = createIpadNativeChromeTheme({
    activeForegroundColor: phoneOnAccent,
    activeTintColor: accent,
    dark: isDark(bg),
    inactiveTintColor: inactive,
    surfaceColor: ipadChromeSurface,
  })
  const navigationState = createNativeTabNavigationState(index, attentionBadges, nativeCopy.tabs)
  const hasNativeStatusBackdrop = showNativePhoneNavBar || (IS_IPAD && showBar)
  const nativeStatusBackdropIsDark = showNativePhoneNavBar
    ? isDark(phoneHeaderSurface)
    : isDark(bg)

  return (
    <NativeCopyProvider value={nativeCopy}>
    <View style={[styles.fill, { backgroundColor: bg }]}>
      <StatusBar style={statusBarStyleForNativeBackdrop(
        hasNativeStatusBackdrop,
        nativeStatusBackdropIsDark,
        statusBarStyle,
      )} />

      <BlurTargetView ref={blurTargetRef} style={webviewLayerStyle}>
        <MobileAdminWebView
          appIcon={appIcon}
          backgroundColor={bg}
          bottomInset={insets.bottom}
          formFactor={nativeFormFactor}
          initialPushPathResolved={initialPushPathResolved}
          nativeAppForeground={nativeAppForeground}
          onError={bootRecovery.recoverBlankWebView}
          onHttpError={bootRecovery.recoverBlankWebView}
          onLoadEnd={() => { flushExternalAuthDelivery(); bootRecovery.noteLoadEnd() }}
          onLoadStart={() => {
            dispatchScreenBar({ kind: 'document-start' })
            bootRecovery.noteLoadStart()
          }}
          onMessage={onMessage}
          onRenderProcessGone={bootRecovery.remountWebView}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          pendingPushPath={pendingPushPath}
          platform={Platform.OS}
          pushSurfaceClientId={pushSurfaceClientId.current}
          runScript={runScript}
          sourceUri={sourceUri}
          webRef={webRef}
          webviewKey={bootRecovery.webviewKey}
        />
      </BlurTargetView>

      {/* After the WebView layer, not before it: the dock floats over a frame
          that now reaches the bottom of the window, and a later sibling is
          what puts it there on Android without relying on `zIndex` alone. */}
      {showBar && IS_ANDROID ? (
        <AndroidTabletTabBar
          activeIndex={index}
          badgeCounts={attentionBadges}
          blurTarget={blurTargetRef}
          activeIndicatorColor={withOpacity(accent, 0.14)}
          activeTintColor={accent}
          bottom={insets.bottom + androidDockGeometry(androidLandscape).bottomGap}
          dark={isDark(ipadChromeSurface)}
          inactiveTintColor={inactive}
          landscape={androidLandscape}
          onAccentColor={phoneOnAccent}
          onIndexChange={onIndexChange}
          rippleColor={withOpacity(accent, 0.18)}
          surfaceColor={ipadChromeSurface}
        />
      ) : null}

      {showBar && !IS_IPAD && !IS_ANDROID ? (
        <IphoneNativeTabBar
          activeTintColor={accent}
          bottomInset={insets.bottom}
          inactiveTintColor={inactive}
          navigationState={navigationState}
          onIndexChange={onIndexChange}
        />
      ) : null}

      {showNativePhoneRootLanes ? (
        <NativePhoneConversationMenuChrome
          accentColor={accent}
          accountAvatarUrl={nativeAccount.avatarUrl}
          accountFocusModeEnabled={nativeAccount.focusModeEnabled}
          accountName={nativeAccount.name}
          accountPresence={nativeAccount.presence}
          blurTarget={blurTargetRef}
          bottomInset={insets.bottom}
          creationAccentColor={strongAccent}
          creationOffersTicket={focusedPresentation.creationOffersTicket}
          creationSheetDark={isDark(creationSheet.surface)}
          dismissCreationMenuVersion={dismissCreationMenuVersion}
          dockLandscape={androidLandscape}
          headerSurface={phoneHeaderSurface}
          headerText={phoneHeaderText}
          landscape={largePhoneLandscape}
          onAccentColor={phoneOnAccent}
          onAccountPress={nativeActions.toggleAccountMenu}
          onToggleFocusMode={nativeActions.toggleFocusMode}
          onCreationMenuOpen={nativeActions.closeTransientMenus}
          onCreateAction={nativeActions.createFromNativeMenu}
          onToolbarAction={nativeActions.runToolbarAction}
          onTeamPress={() => nativeActions.toggleTeamMenu(insets.left + 16)}
          safeTop={insets.top}
          sheetMutedText={creationSheet.mutedText}
          sheetText={creationSheet.text}
          sheetSurface={creationSheet.surface}
          platform={IS_ANDROID ? 'android' : 'ios'}
          showCreationActions={showNativePhoneCreationActions}
          toolbarState={toolbarState}
          teamAvatarUrl={nativeTeamAvatarUrl}
          teamName={ipadTeamName}
        />
      ) : showNativePhoneNavBar ? (
        <NativePhoneNavBar
          accentColor={accent}
          barState={screenBarState}
          dark={isDark(phoneHeaderSurface)}
          headerSurface={phoneHeaderSurface}
          headerText={phoneHeaderText}
          landscape={largePhoneLandscape}
          onAction={nativeActions.runScreenBarAction}
          onBack={nativeActions.runScreenBarBack}
          onTransitionEnd={() => dispatchScreenBar({ kind: 'transition-end' })}
          safeTop={insets.top}
        />
      ) : null}

      {showBar && IS_IPAD ? (
        <IpadNativeChrome
          activeIndex={index}
          account={nativeAccount}
          badgeCounts={attentionBadges}
          onIndexChange={onIndexChange}
          onToggleAccountMenu={nativeActions.toggleAccountMenu}
          onToggleFocusMode={nativeActions.toggleFocusMode}
          onToggleTeamMenu={nativeActions.toggleTeamMenu}
          onToolbarAction={nativeActions.runToolbarAction}
          insetLeft={insets.left}
          insetRight={insets.right}
          leadingReservedWidth={ipadLeadingControlsClearance}
          theme={ipadChromeTheme}
          toolbarState={toolbarState}
          top={ipadChromeTop}
          windowWidth={windowWidth}
          teamAvatarUrl={nativeTeamAvatarUrl}
          teamName={ipadTeamName}
        />
      ) : null}

      {ipadCreationColumn ? (
        <NativeCreationMenu
          accentColor={strongAccent}
          blurTarget={blurTargetRef}
          dark={isDark(creationSheet.surface)}
          dismissVersion={dismissCreationMenuVersion}
          lane={{
            bottom: insets.bottom,
            left: ipadCreationColumn.left + IPAD_NATIVE_CREATION_LANE_INSET,
            right: windowWidth - ipadCreationColumn.right + IPAD_NATIVE_CREATION_LANE_INSET,
          }}
          offersTicket={focusedPresentation.creationOffersTicket}
          onAccentColor={phoneOnAccent}
          onOpen={nativeActions.closeTransientMenus}
          onSelect={nativeActions.createFromNativeMenu}
          sheetMutedText={creationSheet.mutedText}
          sheetSurface={creationSheet.surface}
          sheetText={creationSheet.text}
        />
      ) : null}
    </View>
    </NativeCopyProvider>
  )
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <Shell />
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  webviewLayer: { position: 'absolute', right: 0, left: 0 },
})
