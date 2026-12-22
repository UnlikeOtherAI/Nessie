import { useEffect, useRef, type PropsWithChildren, type RefObject } from 'react'
import { AppState, Platform, StyleSheet, View } from 'react-native'
import { BlurTargetView } from 'expo-blur'
import { setStatusBarStyle, StatusBar } from 'expo-status-bar'
import { SHELL_LAYER_KEY } from '@nessie/screen-bar'
import { NativeCopyProvider, type NativeCopy } from '../i18n/native'
import type { NativeShellDisplay } from '../lib/use-native-shell-display'
import type { NativeScreenBarState } from '../lib/native-screen-bar-state'
import { nativeTeamNameVisible } from '../lib/native-screen-bar'
import { currentNativeScreenBar } from '../lib/native-screen-bar-state'
import type { NativeShellPresentation } from './native-shell-presentation'
import type { createNativeWebviewActions } from '../lib/native-webview-actions'
import { useNativeFocusChrome } from '../lib/use-native-focus-chrome'
import { nativeReadableForeground } from '../lib/native-readable-foreground'
import { statusBarStyleForNativeBackdrop } from '../lib/status-bar'
import { isDark } from '../lib/webview-inject'
import {
  createIpadNativeChromeTheme, getIpadChromeTop, getIpadWindowedLeadingControlsClearance,
  isIpadWindowed, withOpacity,
} from '../lib/ipad-native-chrome'
import { androidDockContentClearance, androidDockGeometry, androidDockShowing } from '../lib/android-tablet-dock'
import { NATIVE_CREATION_LANE_CLEARANCE, nativeCreationSheetPalette } from '../lib/native-creation-menu'
import { nativeAndroidDockClearanceScript, nativeListColumnClearanceScript,
  nativePhoneTabBarClearanceScript } from '../lib/native-shell'
import {
  createNativeTabNavigationState, getNativePhoneHeaderHeight, getNativePhoneBottomChromeClearance,
  getNativeWebviewFrameInsets, isAuthGateRoute, isFullScreenTaskRoute,
  shouldShowNativeScreenBar, shouldShowNativePhoneCreationControl, type LastKnownScreen, type NativeCreationAction,
} from '../lib/native-shell-layout'
import { hasAndroidPages } from './AndroidPages'
import { AndroidTabletTabBar } from './AndroidTabletTabBar'
import { DUO_TAB_RAIL_GAP, DUO_TAB_RAIL_WIDTH, DuoNativeTabRail } from './DuoNativeTabRail'
import { IpadNativeChrome } from './IpadNativeChrome'
import { chatPreviewEnabled } from './NativeChatPreview'
import { NativeCreationMenu } from './NativeCreationMenu'
import { NativeLaunchSplash } from './NativeLaunchSplash'
import { IphoneNativeTabBar } from './IphoneNativeTabBar'
import { resolveIphoneTabBarTintColors } from '../lib/iphone-tab-bar'
import { withProjectShortcutPictures } from '../lib/project-shortcuts'
import { nativeStackTopIsList, type NativeStackTop } from '../lib/native-stack'
import { NativeScreenBar } from './NativeScreenBar'
import type { TabDef } from '../lib/tabs'

const IS_IPAD = Platform.OS === 'ios' && Platform.isPad
const IS_ANDROID = Platform.OS === 'android'
const NATIVE_SPLIT_CREATION_LANE_INSET = 16

/**
 * The app's own navigation stack (modules/nessie-chat/ios/PhoneStack.swift): a system
 * navigation controller that draws the screens and the bar above them, and on an iPad the
 * sections and list column beside it. It carries the admin document inside its web screens,
 * so this frame draws no bar or toolbar of its own and places nothing over the WebView.
 */
export type NativeStackFrame = {
  top: NativeStackTop
  render: (presentation: NativeShellPresentation, creationClearance: number) => React.ReactNode
}

type Props = PropsWithChildren<{
  cachedHomeExpected?: boolean
  nativeStack?: NativeStackFrame
  /** Drawn over the stack: the connection recovery screen. */
  recovery?: React.ReactNode
  /** Room the recovery screen leaves for the stack's header and the tab bar, which go on without the page. */
  recoveryInset?: { top: number; bottom: number }
  stableChatFrame?: boolean
  nativeChatActive?: boolean
  hideHostedAccessibility?: boolean
  /**
   * The native Channels home, drawn in the WebView's place while its tab shows
   * (docs/plans/2026-11-26-native-channels-home.md). It brings its own bar.
   */
  renderNativeHome?: ((presentation: NativeShellPresentation, creationClearance: number) => React.ReactNode) | null
  nativeChannelsRoot: boolean
  creationOverlayOpen: boolean
  /** Opens the native More sheet instead of the page's tab menu. */
  onMore?: () => void
  renderNativeChat: (presentation: NativeShellPresentation, stack: boolean, header: number) => React.ReactNode
  renderNativeSheets: (presentation: NativeShellPresentation) => React.ReactNode
  navigationTabs: TabDef[]
  blurTargetRef: RefObject<View | null>
  currentPath: string | null
  dismissCreationMenuVersion: number
  display: NativeShellDisplay
  index: number
  entryReady?: boolean
  initialLoadPending: boolean
  launchMenuPending?: boolean
  lastKnownScreen: LastKnownScreen
  nativeActions: ReturnType<typeof createNativeWebviewActions>
  nativeCopy: NativeCopy
  connectionRecoveryVisible: boolean
  onCreate: (action: NativeCreationAction) => void
  onIndexChange: (index: number) => void
  onScreenBarTransitionEnd: () => void
  onSplashHidden?: () => void
  presentation: NativeShellPresentation
  runScript: (script: string) => void
  screenBarState: NativeScreenBarState
  statusInkRevision: number
}>

/** Owns native chrome, unsafe edges and clearance around the persistent WebView. */
export const NativeShellFrame = ({
  cachedHomeExpected = false,
  nativeStack, recovery, recoveryInset,
  nativeChatActive, hideHostedAccessibility, stableChatFrame, renderNativeChat, renderNativeHome, renderNativeSheets,
  nativeChannelsRoot, creationOverlayOpen,
  onMore, blurTargetRef, children, currentPath,
  dismissCreationMenuVersion, display, index,
  entryReady = false,
  initialLoadPending, launchMenuPending, lastKnownScreen,
  nativeActions, nativeCopy, connectionRecoveryVisible, onCreate, onIndexChange, onScreenBarTransitionEnd,
  onSplashHidden,
  presentation, runScript, screenBarState, navigationTabs, statusInkRevision,
}: Props): React.JSX.Element => {
  const { androidKeyboardOpen, androidLandscape, duoLayout, insets, keyboardOpen, keyboardOverlap,
    largePhoneLandscape, screenDimensions, windowHeight, tablet, windowWidth } = display
  const tabsOnSide = duoLayout !== null
  // Hide the tab bar until we know the user is past the login/bootstrap gate,
  // or while the cached native Channels home is already presenting on cold start.
  const nativeHome = Boolean(renderNativeHome)
  const hostedHidden = nativeHome || Boolean(hideHostedAccessibility)
  // The stack shows its bar from the first screen the signed-in page names,
  // or immediately when the cached native Channels home opens on cold launch.
  const stackShowing = nativeStack?.top.bar === true && !connectionRecoveryVisible
  const cachedHomeBoot = Boolean(cachedHomeExpected && !connectionRecoveryVisible && currentPath === null)
  const launchPending = initialLoadPending && !entryReady && !stackShowing
    && (!nativeHome || Boolean(launchMenuPending))
  // Focus mode and theme switches travel on the page's own 300ms curve once
  // visible; while the splash covers cold launch, colours snap immediately.
  const focusedPresentation = useNativeFocusChrome(presentation, { animate: !launchPending })
  const {
    accent,
    attentionBadges,
    background: bg,
    chromeSurface: ipadChromeSurface,
    inactive,
    listColumn,
    nativeAccount,
    phoneHeaderSurface,
    phoneHeaderText: authoredHeaderText,
    phoneOnAccent,
    strongAccent,
    teamAvatarUrl: nativeTeamAvatarUrl,
    teamName: ipadTeamName,
  } = focusedPresentation
  const phoneHeaderText = nativeReadableForeground(
    phoneHeaderSurface, authoredHeaderText, focusedPresentation.phoneText,
  )
  const creationSheet = nativeCreationSheetPalette(focusedPresentation)
  const androidOnAccent = IS_ANDROID ? nativeReadableForeground(accent, phoneOnAccent, phoneHeaderText) : phoneOnAccent
  const creationOnAccent = nativeReadableForeground(strongAccent, phoneOnAccent, creationSheet.text)
  useEffect(() => {
    if (IS_IPAD || Platform.OS !== 'ios') return
    runScript(nativePhoneTabBarClearanceScript(insets.bottom, keyboardOpen, tabsOnSide))
  }, [insets.bottom, keyboardOpen, runScript, tabsOnSide])

  const stackCachedHome = (nativeStack?.top.kind === 'home' && stackShowing) || cachedHomeBoot
  const pastAuthGate = nativeHome || stackCachedHome
    || (!connectionRecoveryVisible && currentPath != null && !isAuthGateRoute(currentPath))
  const showBar = pastAuthGate && (nativeHome || stackCachedHome
    || (currentPath !== null && !isFullScreenTaskRoute(currentPath, tablet)))
  const showDuoRail = showBar && tabsOnSide
  const contentLeft = duoLayout ? Math.max(duoLayout.left, insets.left, DUO_TAB_RAIL_GAP) : 0
  const contentRight = duoLayout ? Math.max(
    duoLayout.right, insets.right, showDuoRail ? DUO_TAB_RAIL_WIDTH + 2 * DUO_TAB_RAIL_GAP : 0,
  ) : 0
  const isTabRoot = lastKnownScreen.type === 'root'
  const dockOverList = nativeStack && nativeStack.top.kind !== 'none'
    ? nativeStackTopIsList(nativeStack.top)
    : nativeHome || cachedHomeBoot || isTabRoot
  const showNativeScreenBar = !nativeStack && !nativeChatActive && !nativeHome
    && shouldShowNativeScreenBar({ isIpad: IS_IPAD, pastAuthGate })
  // The web owns layout: its shell descriptor is the authoritative split row.
  const splitBar = largePhoneLandscape
    || (screenBarState.currentLayerKey === null && screenBarState.bars[SHELL_LAYER_KEY] !== undefined)
  const channelsTabSelected = navigationTabs[index]?.key === 'channels'
  const creationSuspended = focusedPresentation.creationSuspended || creationOverlayOpen
    || connectionRecoveryVisible || (currentPath !== null && isAuthGateRoute(currentPath))
  const showNativePhoneCreationActions = !tablet && channelsTabSelected && shouldShowNativePhoneCreationControl({
    bandShowing: showNativeScreenBar, isTabRoot,
    leading: currentNativeScreenBar(screenBarState)?.leading ?? null,
    nativeChannelsRoot: nativeStack
      ? nativeStack.top.kind === 'home' ? nativeChannelsRoot
        : nativeStack.top.kind === 'menu' && isTabRoot && lastKnownScreen.section === 'channels'
      : nativeHome ? nativeChannelsRoot : null,
    section: lastKnownScreen.section, showTabBar: showBar, split: splitBar,
    suspended: creationSuspended,
  })
  // Large-phone split layouts keep creation on the pinned Channels column.
  // Tablets use the shared rail creation menu instead.
  const nativeCreationColumn = !nativeHome && !tablet && !creationSuspended
    && splitBar && showBar && listColumn?.section === 'channels'
    ? listColumn
    : null

  // The dock floats over a WebView that runs to the bottom of the window, so
  // this one value is every bottom clearance the page gets — and it is zero on
  // a route that draws no dock.
  const androidDockClearance = androidDockContentClearance({
    bottomInset: insets.bottom,
    dockShowing: IS_ANDROID && !tablet && androidDockShowing({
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
    runScript(nativeListColumnClearanceScript(nativeCreationColumn ? NATIVE_CREATION_LANE_CLEARANCE : 0))
  }, [nativeCreationColumn, runScript])

  // The native frame owns all unsafe edges. In particular, a phone tab root is
  // not always a direct aside/main child in the web DOM, so relying on injected
  // CSS can leave its first row beneath the status bar.
  const ipadChromeTop = getIpadChromeTop(insets.top)
  const ipadLeadingControlsClearance = getIpadWindowedLeadingControlsClearance(
    IS_IPAD && isIpadWindowed({
      screenHeight: screenDimensions.height, screenWidth: screenDimensions.width, windowHeight, windowWidth,
    }),
  )
  const tabletChromeTheme = createIpadNativeChromeTheme({
    activeForegroundColor: phoneOnAccent, activeTintColor: accent, dark: isDark(bg),
    inactiveTintColor: inactive, surfaceColor: ipadChromeSurface,
  })
  const webviewInsets = getNativeWebviewFrameInsets({
    ipadChromeTop,
    isIpad: IS_IPAD,
    platform: Platform.OS,
    safeArea: insets,
    nativePhoneHeaderHeight: getNativePhoneHeaderHeight(largePhoneLandscape),
    showNativeScreenBar: stableChatFrame && !nativeHome
      ? shouldShowNativeScreenBar({ isIpad: IS_IPAD, pastAuthGate }) : showNativeScreenBar,
    showTabBar: showBar,
  })
  // The frame ends at the keyboard's top edge (src/lib/keyboard-overlap.ts), so
  // WebKit has nothing to pan and the page keeps its header and history.
  // The stack lays the document out inside its own screens; React's wrapper keeps one size.
  const webviewLayerStyle = {
    ...styles.webviewLayer,
    left: contentLeft,
    right: contentRight,
    top: nativeStack ? 0 : webviewInsets.top,
    bottom: nativeStack ? 0 : Math.max(webviewInsets.bottom, keyboardOverlap),
  }
  const navigationState = withProjectShortcutPictures(
    createNativeTabNavigationState(index, attentionBadges, nativeCopy.tabs, navigationTabs),
    presentation.projectShortcuts,
  )
  const hasNativeStatusBackdrop = stackShowing || cachedHomeBoot || Boolean(nativeChatActive) || nativeHome
    || showNativeScreenBar || (tablet && showBar)
  const nativeStatusBackdropIsDark = stackShowing || cachedHomeBoot || nativeChatActive || nativeHome
    || showNativeScreenBar
    ? isDark(phoneHeaderSurface)
    : isDark(bg)

  const barStyle = statusBarStyleForNativeBackdrop(nativeStatusBackdropIsDark)
  const lastBarStyleRef = useRef(barStyle)
  const hasStack = Boolean(nativeStack)
  useEffect(() => {
    const styleChanged = lastBarStyleRef.current !== barStyle
    lastBarStyleRef.current = barStyle
    if ((!chatPreviewEnabled && !hasStack) || launchPending || !hasNativeStatusBackdrop) return
    // UIKit can restore its default ink when a sheet or navigation controller leaves.
    // RN deduplicates identical StatusBar props, even across that handoff.
    const restore = (animated: boolean) => setStatusBarStyle(barStyle, animated)
    const frame = requestAnimationFrame(() => restore(styleChanged))
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') restore(false)
    })
    return () => {
      cancelAnimationFrame(frame)
      subscription.remove()
    }
  }, [
    barStyle, currentPath, hasNativeStatusBackdrop, launchPending, nativeChatActive, statusInkRevision,
    hasStack, nativeStack?.top.kind, nativeStack?.top.depth,
  ])

  return (
    <NativeCopyProvider value={nativeCopy}>
    <View style={[styles.fill, { backgroundColor: bg }]}>
      <StatusBar animated style={barStyle} />

      {(nativeChatActive || nativeHome) && (
        <View pointerEvents="none" style={{ height: insets.top, backgroundColor: phoneHeaderSurface }} />
      )}
      <BlurTargetView ref={blurTargetRef} style={webviewLayerStyle}>
        <View style={styles.fill} pointerEvents={nativeHome ? 'none' : 'auto'}
          accessibilityElementsHidden={hostedHidden} importantForAccessibility={hostedHidden ? 'no-hide-descendants' : 'auto'}>
          {children}
          {nativeStack ? null : recovery}
        </View>
        {!nativeStack && (!nativeHome || IS_ANDROID) && !connectionRecoveryVisible
          && renderNativeChat(focusedPresentation, false, 0)}
        {renderNativeHome?.(focusedPresentation, showNativePhoneCreationActions ? NATIVE_CREATION_LANE_CLEARANCE : 0)}
      </BlurTargetView>

      {nativeStack ? (
        <View style={[styles.webviewLayer, { left: contentLeft, right: contentRight, top: 0, bottom: 0 }]}>
          {nativeStack.render(focusedPresentation, showNativePhoneCreationActions ? NATIVE_CREATION_LANE_CLEARANCE : 0)}
        </View>
      ) : null}
      {nativeStack && recovery ? (
        <View style={[styles.webviewLayer, { left: contentLeft, right: contentRight,
          top: recoveryInset?.top ?? 0, bottom: recoveryInset?.bottom ?? 0 }]}>
          {recovery}
        </View>
      ) : null}

      {!nativeStack && stableChatFrame && !nativeHome && !connectionRecoveryVisible && (
        <View pointerEvents="box-none" style={[styles.webviewLayer, { left: contentLeft, right: contentRight,
          top: insets.top, bottom: Math.max(webviewInsets.bottom, keyboardOverlap) }]}>
          {renderNativeChat(focusedPresentation, true, webviewInsets.top - insets.top)}
        </View>
      )}

      {/* After the WebView layer, not before it: the dock floats over a frame
          that now reaches the bottom of the window, and a later sibling is
          what puts it there on Android without relying on `zIndex` alone. */}
      {showBar && IS_ANDROID && !tabsOnSide && !androidKeyboardOpen && (!tablet || hostedHidden) ? (
        <AndroidTabletTabBar
          tabs={navigationTabs}
          navigationState={navigationState}
          onMore={onMore ?? nativeActions.toggleTabMenu}
          activeIndex={index}
          badgeCounts={attentionBadges}
          blurTarget={blurTargetRef}
          activeTintColor={accent}
          bottom={insets.bottom + (hasAndroidPages ? 0 : androidDockGeometry(androidLandscape).bottomGap)}
          dark={isDark(ipadChromeSurface)}
          inactiveTintColor={inactive}
          landscape={androidLandscape}
          onAccentColor={androidOnAccent}
          onIndexChange={onIndexChange}
          rippleColor={withOpacity(accent, 0.18)}
          surfaceColor={ipadChromeSurface}
        />
      ) : null}

      {showBar && !IS_IPAD && !IS_ANDROID && !tabsOnSide ? (
        <IphoneNativeTabBar
          tabs={navigationTabs}
          bottomInset={insets.bottom}
          navigationState={navigationState}
          onIndexChange={onIndexChange}
          onMore={onMore ?? nativeActions.toggleTabMenu}
          {...resolveIphoneTabBarTintColors({ dockOverList, ...focusedPresentation })}
        />
      ) : null}

      {showDuoRail && duoLayout ? (
        <DuoNativeTabRail
          bottom={Math.max(insets.bottom, keyboardOverlap) + DUO_TAB_RAIL_GAP}
          navigationState={navigationState}
          onIndexChange={onIndexChange}
          tabs={navigationTabs}
          theme={tabletChromeTheme}
          top={Math.max(insets.top, duoLayout.railTop) + DUO_TAB_RAIL_GAP}
        />
      ) : null}

      {showNativeScreenBar ? (
        <NativeScreenBar accentColor={accent} account={nativeAccount} barState={screenBarState}
          dark={isDark(phoneHeaderSurface)} headerSurface={phoneHeaderSurface} headerText={phoneHeaderText}
          onAccentColor={IS_ANDROID ? androidOnAccent : undefined}
          dangerColor={IS_ANDROID ? focusedPresentation.chatColors?.danger : undefined}
          landscape={largePhoneLandscape} onAction={nativeActions.runScreenBarAction}
          onMenu={nativeActions.openScreenBarMenu}
          onBack={nativeActions.runScreenBarBack} onTransitionEnd={onScreenBarTransitionEnd}
          insetLeft={contentLeft} insetRight={contentRight}
          safeTop={insets.top} split={tablet || splitBar} teamAvatarUrl={nativeTeamAvatarUrl}
          teamName={ipadTeamName} showTeamName={nativeTeamNameVisible(currentPath)} />
      ) : null}

      {showNativePhoneCreationActions ? (
        <NativeCreationMenu accentColor={strongAccent} blurTarget={blurTargetRef}
          dark={isDark(creationSheet.surface)} dismissVersion={dismissCreationMenuVersion}
          lane={{ bottom: insets.bottom + (tabsOnSide ? DUO_TAB_RAIL_GAP : getNativePhoneBottomChromeClearance(
            IS_ANDROID ? 'android' : 'ios', androidLandscape,
          )), left: contentLeft + 16, right: contentRight + 16 }}
          offersTicket={focusedPresentation.creationOffersTicket}
          offersProject={focusedPresentation.creationOffersProject}
          onAccentColor={creationOnAccent} onOpen={nativeActions.closeTransientMenus}
          onSelect={onCreate} sheetMutedText={creationSheet.mutedText}
          sheetSurface={creationSheet.surface} sheetText={creationSheet.text} />
      ) : null}

      {showBar && IS_IPAD && !nativeStack ? (
        <IpadNativeChrome account={nativeAccount} bar={screenBarState.bars[SHELL_LAYER_KEY] ?? null}
          onAction={nativeActions.runScreenBarAction} onMenu={nativeActions.openScreenBarMenu}
          onBack={nativeActions.runScreenBarBack} dark={isDark(ipadChromeSurface)}
          insetLeft={insets.left} insetRight={insets.right} leadingReservedWidth={ipadLeadingControlsClearance}
          theme={tabletChromeTheme} top={ipadChromeTop} windowWidth={windowWidth}
          teamAvatarUrl={nativeTeamAvatarUrl} teamName={ipadTeamName}
          showTeamName={nativeTeamNameVisible(currentPath)} />
      ) : null}

      {nativeCreationColumn ? (
        <NativeCreationMenu
          accentColor={strongAccent}
          blurTarget={blurTargetRef}
          dark={isDark(creationSheet.surface)}
          dismissVersion={dismissCreationMenuVersion}
          lane={{
            bottom: insets.bottom + (IS_ANDROID ? getNativePhoneBottomChromeClearance(
              'android', androidLandscape,
            ) : 0),
            left: contentLeft + nativeCreationColumn.left + NATIVE_SPLIT_CREATION_LANE_INSET,
            right: windowWidth - contentLeft - nativeCreationColumn.right + NATIVE_SPLIT_CREATION_LANE_INSET,
          }}
          offersTicket={focusedPresentation.creationOffersTicket}
          offersProject={focusedPresentation.creationOffersProject}
          onAccentColor={creationOnAccent}
          onOpen={nativeActions.closeTransientMenus}
          onSelect={onCreate}
          sheetMutedText={creationSheet.mutedText}
          sheetSurface={creationSheet.surface}
          sheetText={creationSheet.text}
        />
      ) : null}
      {!connectionRecoveryVisible && renderNativeSheets(focusedPresentation)}
      <NativeLaunchSplash pending={launchPending} onHidden={onSplashHidden} />
    </View>
    </NativeCopyProvider>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  webviewLayer: { position: 'absolute', right: 0, left: 0 },
})
