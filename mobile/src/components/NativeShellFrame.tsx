import { useEffect, useRef, type ReactNode } from 'react'
import { AppState, Platform, StyleSheet, View } from 'react-native'
import { setStatusBarStyle, StatusBar } from 'expo-status-bar'
import { NativeCopyProvider, type NativeCopy } from '../i18n/native'
import { createNativeTabNavigationState } from '../lib/compact-native-tab-navigation'
import { IPHONE_TAB_BAR_HEIGHT, resolveIphoneTabBarTintColors } from '../lib/iphone-tab-bar'
import { isDark } from '../lib/native-colour'
import {
  NATIVE_CREATION_LANE_CLEARANCE, nativeCreationSheetPalette, type NativeCreationAction,
} from '../lib/native-creation-menu'
import { nativeReadableForeground, nativeVisibleAccent } from '../lib/native-readable-foreground'
import { nativeStackTopIsList, type NativeStackTop } from '../lib/native-stack'
import { withProjectShortcutPictures } from '../lib/project-shortcuts'
import { statusBarStyleForNativeBackdrop } from '../lib/status-bar'
import type { TabDef } from '../lib/tabs'
import { useNativeFocusChrome } from '../lib/use-native-focus-chrome'
import type { NativeShellDisplay } from '../lib/use-native-shell-display'
import { AndroidDock } from './AndroidDock'
import { FamilyShellChrome, type FamilyShell } from './FamilyShellChrome'
import { DUO_TAB_RAIL_GAP, DUO_TAB_RAIL_WIDTH, DuoNativeTabRail } from './DuoNativeTabRail'
import { IphoneNativeTabBar } from './IphoneNativeTabBar'
import { NativeCreationMenu } from './NativeCreationMenu'
import { NativeLaunchSplash } from './NativeLaunchSplash'
import type { NativeShellPresentation } from './native-shell-presentation'

const IS_IPAD = Platform.OS === 'ios' && Platform.isPad
const IS_IOS = Platform.OS === 'ios'
const IS_ANDROID = Platform.OS === 'android'
/** The creation control stands this far in from the content's own edge. */
const CREATION_LANE_INSET = 16
/** The page of T3 Code's own app (`T3Look.swift`, `T3Look.kt`). */
const T3_PAPER = { light: '#fcfcfc', dark: '#0a0a0a' }

type Draw = (presentation: NativeShellPresentation) => ReactNode

type Props = {
  /** The app is starting: the splash stays until something is drawn. */
  starting: boolean
  /** The iOS stack shows the Channels list of the last run while the session is on its way. */
  cachedHomeExpected: boolean
  /** Android: the Channels list of the last run, over the screens until the first of them is drawn. */
  renderLaunchList: Draw | null
  launchListPainted: boolean
  /** What stands in front of every screen: the way in, or the reason there is none now. */
  front: ReactNode
  /** What the iOS stack says is on top (`PhoneStack.swift`). */
  stackTop: NativeStackTop
  /** The iOS stack, or Android's Compose screens. `creationClearance` is what the creation control covers. */
  renderScreens: (presentation: NativeShellPresentation, creationClearance: number) => ReactNode
  renderSheets: Draw
  /** The open screen's address, or null while nobody is signed in. */
  currentPath: string | null
  /** The open screen is the first one of its tab. */
  atTabRoot: boolean
  /** The open screen takes the whole phone, tabs included. */
  fullScreen: boolean
  /** The open screen stands on T3 Code's own paper, behind the bar too. */
  t3Paper: boolean
  tabs: TabDef[]
  index: number
  onIndexChange: (index: number) => void
  onMore: () => void
  creationAvailable: boolean
  /** Something covers the list, so its creation control stands down. */
  creationCovered: boolean
  dismissCreationMenuVersion: number
  onCreate: (action: NativeCreationAction) => void
  display: NativeShellDisplay
  nativeCopy: NativeCopy
  presentation: NativeShellPresentation
  /** Nessie Family's sections, which stand in place of the tabs and beside the screens on a tablet. */
  family: FamilyShell | null
  /** Grows when UIKit may have put its own status bar ink back. */
  statusInkRevision: number
}

/** What is around the native screens: the tabs, the creation control, the status bar, the splash, and their places. */
export const NativeShellFrame = ({
  starting, cachedHomeExpected, renderLaunchList, launchListPainted, front, stackTop, renderScreens, renderSheets,
  currentPath, atTabRoot, fullScreen, t3Paper, tabs, index, onIndexChange, onMore, creationAvailable, creationCovered,
  dismissCreationMenuVersion, onCreate, display, family, nativeCopy, presentation, statusInkRevision,
}: Props): React.JSX.Element => {
  const { androidKeyboardOpen, duoLayout, insets, keyboardOverlap, tablet } = display
  const inFront = front !== null
  const launchList = renderLaunchList !== null
  const tabsOnSide = duoLayout !== null && family === null
  // The stack has a bar from its first screen on, or at once when it opens on the list of the last run.
  const stackShowing = stackTop.bar && !inFront
  const cachedHome = cachedHomeExpected && !inFront && currentPath === null
  const launchPending = starting && !stackShowing && (!launchList || !launchListPainted)
  // Focus mode and theme switches fade once there is something to see; behind the splash colours snap.
  const theme = useNativeFocusChrome(presentation, { animate: !launchPending })
  const { accent, background, chromeSurface, inactive, phoneHeaderSurface, phoneOnAccent, strongAccent } = theme
  // Focus gives the light page a dark accent, which the dark dock would swallow.
  const dockAccent = nativeVisibleAccent(chromeSurface, accent, theme.phoneHeaderText)

  const onHome = (stackTop.kind === 'home' && stackShowing) || cachedHome
  const showTabs = launchList || onHome || (!inFront && currentPath !== null && !fullScreen)
  const showSideTabs = showTabs && tabsOnSide
  const contentLeft = family && !inFront ? family.width
    : duoLayout ? Math.max(duoLayout.left, insets.left, DUO_TAB_RAIL_GAP) : 0
  const contentRight = duoLayout ? Math.max(
    duoLayout.right, insets.right, showSideTabs ? DUO_TAB_RAIL_WIDTH + 2 * DUO_TAB_RAIL_GAP : 0,
  ) : 0
  // The Compose pages start under the status bar. The iOS stack and what stands in front fill the window.
  const content = [styles.content, { left: contentLeft, right: contentRight }]
  const screens = IS_ANDROID ? [content, { top: insets.top }] : content

  const showCreation = IS_IOS && !tablet && tabs[index]?.key === 'channels' && showTabs && !creationCovered
    && !inFront && stackTop.kind === 'home' && creationAvailable
  const sheet = nativeCreationSheetPalette(theme)

  const navigationState = withProjectShortcutPictures(
    createNativeTabNavigationState(index, theme.attentionBadges, tabs), presentation.projectShortcuts,
  )
  const overList = !t3Paper && (stackTop.kind === 'none' ? cachedHome || atTabRoot : nativeStackTopIsList(stackTop))

  // The status bar stands over the header's colour as soon as a screen draws one.
  const overHeader = IS_ANDROID ? !inFront || launchList : stackShowing || cachedHome
  const hasBackdrop = overHeader || (tablet && showTabs)
  // T3's paper follows the pages, light or dark. `background` is the shell's own colour, dark under some light themes.
  const pages = theme.chatColors?.surface || background
  const header = !t3Paper ? phoneHeaderSurface : isDark(pages) ? T3_PAPER.dark : T3_PAPER.light
  const barStyle = statusBarStyleForNativeBackdrop(isDark(overHeader ? header : background))
  const lastBarStyleRef = useRef(barStyle)
  useEffect(() => {
    const styleChanged = lastBarStyleRef.current !== barStyle
    lastBarStyleRef.current = barStyle
    if (!IS_IOS || launchPending || !hasBackdrop) return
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
  }, [barStyle, currentPath, hasBackdrop, launchPending, statusInkRevision, stackTop.kind, stackTop.depth])

  return (
    <NativeCopyProvider value={nativeCopy}>
    <View style={[styles.fill, { backgroundColor: background }]}>
      <StatusBar animated style={barStyle} />

      {IS_ANDROID && overHeader && (
        <View pointerEvents="none" style={{ height: insets.top, backgroundColor: header }} />
      )}
      <View style={screens}>
        {(IS_IOS || !inFront) && renderScreens(theme, showCreation ? NATIVE_CREATION_LANE_CLEARANCE : 0)}
        {renderLaunchList?.(theme)}
      </View>
      {inFront ? <View style={screens}>{front}</View> : null}

      {/* A later sibling, so that Android draws it over the screens. */}
      {family && showTabs && (family.width > 0 || !androidKeyboardOpen) ? <FamilyShellChrome {...family} /> : null}

      {showTabs && !family && IS_ANDROID && !tabsOnSide && !androidKeyboardOpen ? (
        <AndroidDock navigationState={navigationState} bottom={insets.bottom}
          palette={{ rail: t3Paper ? header : chromeSurface, railInk: inactive, accent: dockAccent,
            onAccent: nativeReadableForeground(dockAccent, phoneOnAccent,
              nativeReadableForeground(phoneHeaderSurface, theme.phoneHeaderText, theme.phoneText)) }}
          onIndexChange={onIndexChange} onMore={onMore} />
      ) : null}

      {showTabs && !family && IS_IOS && !IS_IPAD && !tabsOnSide ? (
        <IphoneNativeTabBar tabs={tabs} bottomInset={insets.bottom} navigationState={navigationState}
          onIndexChange={onIndexChange} onMore={onMore}
          {...resolveIphoneTabBarTintColors({ dockOverList: overList, ...theme })} />
      ) : null}

      {showSideTabs && duoLayout ? (
        <DuoNativeTabRail tabs={tabs} navigationState={navigationState} onIndexChange={onIndexChange}
          bottom={Math.max(insets.bottom, keyboardOverlap) + DUO_TAB_RAIL_GAP}
          top={Math.max(insets.top, duoLayout.railTop) + DUO_TAB_RAIL_GAP}
          colors={{ accent, onAccent: phoneOnAccent, ink: inactive, surface: chromeSurface }}
          dark={isDark(background)} />
      ) : null}

      {showCreation ? (
        <NativeCreationMenu accentColor={strongAccent} dark={isDark(sheet.surface)}
          dismissVersion={dismissCreationMenuVersion}
          lane={{
            bottom: insets.bottom + (tabsOnSide ? DUO_TAB_RAIL_GAP : IPHONE_TAB_BAR_HEIGHT),
            left: contentLeft + CREATION_LANE_INSET, right: contentRight + CREATION_LANE_INSET,
          }}
          offers={theme.creationOffers}
          onAccentColor={nativeReadableForeground(strongAccent, phoneOnAccent, sheet.text)} onSelect={onCreate}
          sheetMutedText={sheet.mutedText} sheetSurface={sheet.surface} sheetText={sheet.text} />
      ) : null}

      {!inFront && renderSheets(theme)}
      <NativeLaunchSplash pending={launchPending} />
    </View>
    </NativeCopyProvider>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { position: 'absolute', top: 0, bottom: 0 },
})
