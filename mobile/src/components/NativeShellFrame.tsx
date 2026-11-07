import { useEffect, type PropsWithChildren, type RefObject } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { BlurTargetView } from 'expo-blur'
import { StatusBar } from 'expo-status-bar'
import { SHELL_LAYER_KEY } from '@nessie/screen-bar'
import { NativeCopyProvider, type NativeCopy } from '../i18n/native'
import type { NativeShellDisplay } from '../lib/use-native-shell-display'
import type { NativeScreenBarState } from '../lib/native-screen-bar-state'
import { nativeTeamNameVisible } from '../lib/native-screen-bar'
import { currentNativeScreenBar } from '../lib/native-screen-bar-state'
import type { NativeShellPresentation } from './native-shell-presentation'
import type { createNativeWebviewActions } from '../lib/native-webview-actions'
import { useNativeFocusChrome } from '../lib/use-native-focus-chrome'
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
  shouldShowNativeScreenBar, shouldShowNativePhoneCreationControl, type LastKnownScreen,
} from '../lib/native-shell-layout'
import { withProjectShortcuts } from '../lib/project-shortcuts'
import { nativeSelectTabScript } from '../lib/native-phone-navigation'
import { TABS } from '../lib/tabs'
import { AndroidTabletTabBar } from './AndroidTabletTabBar'
import { IpadNativeChrome } from './IpadNativeChrome'
import { NativeCreationMenu } from './NativeCreationMenu'
import { IphoneNativeTabBar } from './IphoneNativeTabBar'
import { NativeScreenBar } from './NativeScreenBar'

const IS_IPAD = Platform.OS === 'ios' && Platform.isPad
const IS_ANDROID = Platform.OS === 'android'
const NATIVE_SPLIT_CREATION_LANE_INSET = 16

type Props = PropsWithChildren<{
  blurTargetRef: RefObject<View | null>
  currentPath: string | null
  dismissCreationMenuVersion: number
  display: NativeShellDisplay
  index: number
  lastKnownScreen: LastKnownScreen
  nativeActions: ReturnType<typeof createNativeWebviewActions>
  nativeCopy: NativeCopy
  connectionRecoveryVisible: boolean
  onIndexChange: (index: number) => void
  onScreenBarTransitionEnd: () => void
  presentation: NativeShellPresentation
  runScript: (script: string) => void
  screenBarState: NativeScreenBarState
}>

/** Owns native chrome, unsafe edges and clearance around the persistent WebView. */
export const NativeShellFrame = ({
  blurTargetRef, children, currentPath, dismissCreationMenuVersion, display, index, lastKnownScreen,
  nativeActions, nativeCopy, connectionRecoveryVisible, onIndexChange, onScreenBarTransitionEnd,
  presentation, runScript, screenBarState,
}: Props): React.JSX.Element => {
  const { androidKeyboardOpen, androidLandscape, insets, keyboardOpen, keyboardOverlap,
    largePhoneLandscape, screenDimensions, windowHeight, tablet, windowWidth } = display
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
    teamAvatarUrl: nativeTeamAvatarUrl,
    teamName: ipadTeamName,
  } = focusedPresentation
  const creationSheet = nativeCreationSheetPalette(focusedPresentation)
  useEffect(() => {
    if (IS_IPAD || Platform.OS !== 'ios') return
    runScript(nativePhoneTabBarClearanceScript(insets.bottom, keyboardOpen))
  }, [insets.bottom, keyboardOpen, runScript])

  // Hide the tab bar until we know the user is past the login/bootstrap gate.
  const pastAuthGate = !connectionRecoveryVisible && currentPath != null && !isAuthGateRoute(currentPath)
  const showBar = pastAuthGate && !isFullScreenTaskRoute(currentPath)
  const isTabRoot = lastKnownScreen.type === 'root'
  const showNativeScreenBar = shouldShowNativeScreenBar({ isIpad: IS_IPAD, pastAuthGate })
  // The web owns layout: its shell descriptor is the authoritative split row.
  const splitBar = largePhoneLandscape
    || (screenBarState.currentLayerKey === null && screenBarState.bars[SHELL_LAYER_KEY] !== undefined)
  const showNativePhoneCreationActions = shouldShowNativePhoneCreationControl({
    bandShowing: showNativeScreenBar && !tablet, isTabRoot,
    leading: currentNativeScreenBar(screenBarState)?.leading ?? null,
    section: lastKnownScreen.section, showTabBar: showBar, split: splitBar,
    suspended: focusedPresentation.creationSuspended,
  })
  // Large-phone split layouts keep creation on the pinned Channels column.
  // Tablets use the shared rail creation menu instead.
  const nativeCreationColumn = !tablet && splitBar && showBar && listColumn?.section === 'channels'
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
    showNativeScreenBar,
    showTabBar: showBar,
  })
  // The frame ends at the keyboard's top edge (src/lib/keyboard-overlap.ts), so
  // WebKit has nothing to pan and the page keeps its header and history.
  const webviewLayerStyle = {
    ...styles.webviewLayer,
    top: webviewInsets.top,
    bottom: Math.max(webviewInsets.bottom, keyboardOverlap),
  }
  const navigationState = withProjectShortcuts(
    createNativeTabNavigationState(index, attentionBadges, nativeCopy.tabs), presentation.projectShortcuts,
  )
  const selectTab = (next: number): void => {
    const route = navigationState.routes[next]
    if (!route) return
    const shortcut = presentation.projectShortcuts.find(item => route.key === 'project:' + item.id)
    if (shortcut) {
      runScript(nativeSelectTabScript(shortcut.path))
      return
    }
    const sectionIndex = TABS.findIndex(tab => tab.key === route.key)
    if (sectionIndex >= 0) onIndexChange(sectionIndex)
  }
  const hasNativeStatusBackdrop = showNativeScreenBar || (tablet && showBar)
  const nativeStatusBackdropIsDark = showNativeScreenBar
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
        {children}
      </BlurTargetView>

      {/* After the WebView layer, not before it: the dock floats over a frame
          that now reaches the bottom of the window, and a later sibling is
          what puts it there on Android without relying on `zIndex` alone. */}
      {showBar && IS_ANDROID && !tablet ? (
        <AndroidTabletTabBar
          activeIndex={navigationState.index}
          navigationState={presentation.projectShortcuts.length ? navigationState : undefined}
          onMore={nativeActions.toggleTabMenu}
          badgeCounts={attentionBadges}
          blurTarget={blurTargetRef}
          activeIndicatorColor={withOpacity(accent, 0.14)}
          activeTintColor={accent}
          bottom={insets.bottom + androidDockGeometry(androidLandscape).bottomGap}
          dark={isDark(ipadChromeSurface)}
          inactiveTintColor={inactive}
          landscape={androidLandscape}
          onAccentColor={phoneOnAccent}
          onIndexChange={selectTab}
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
          onIndexChange={selectTab}
          onMore={nativeActions.toggleTabMenu}
        />
      ) : null}

      {showNativeScreenBar ? (
        <NativeScreenBar accentColor={accent} account={nativeAccount} barState={screenBarState}
          dark={isDark(phoneHeaderSurface)} headerSurface={phoneHeaderSurface} headerText={phoneHeaderText}
          landscape={largePhoneLandscape} onAction={nativeActions.runScreenBarAction}
          onMenu={nativeActions.openScreenBarMenu}
          onBack={nativeActions.runScreenBarBack} onTransitionEnd={onScreenBarTransitionEnd}
          safeTop={insets.top} split={tablet || splitBar} teamAvatarUrl={nativeTeamAvatarUrl}
          teamName={ipadTeamName} showTeamName={nativeTeamNameVisible(currentPath)} />
      ) : null}

      {showNativePhoneCreationActions ? (
        <NativeCreationMenu accentColor={strongAccent} blurTarget={blurTargetRef}
          dark={isDark(creationSheet.surface)} dismissVersion={dismissCreationMenuVersion}
          lane={{ bottom: insets.bottom + getNativePhoneBottomChromeClearance(
            IS_ANDROID ? 'android' : 'ios', androidLandscape,
          ), left: 16, right: 16 }} offersTicket={focusedPresentation.creationOffersTicket}
          onAccentColor={phoneOnAccent} onOpen={nativeActions.closeTransientMenus}
          onSelect={nativeActions.createFromNativeMenu} sheetMutedText={creationSheet.mutedText}
          sheetSurface={creationSheet.surface} sheetText={creationSheet.text} />
      ) : null}

      {showBar && IS_IPAD ? (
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
            left: nativeCreationColumn.left + NATIVE_SPLIT_CREATION_LANE_INSET,
            right: windowWidth - nativeCreationColumn.right + NATIVE_SPLIT_CREATION_LANE_INSET,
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

const styles = StyleSheet.create({
  fill: { flex: 1 },
  webviewLayer: { position: 'absolute', right: 0, left: 0 },
})
