import type { ScreenBarLeading } from '@nessie/screen-bar'
import { androidDockGeometry } from './android-tablet-dock'
import { getIpadContentTop } from './ipad-native-chrome'
import { IPHONE_TAB_BAR_HEIGHT } from './iphone-tab-bar'
import { DEFAULT_TAB_KEY, TABS, type TabDef, type TabKey } from './tabs'
import type { ScreenType } from './native-shell-message'

export const NATIVE_PHONE_MENU_HEADER_HEIGHT = 64
export const NATIVE_PHONE_LANDSCAPE_HEADER_HEIGHT = 46
// Align the compact landscape header with the system's floating tab controls,
// rather than letting its team and account actions crowd the corners.
export const NATIVE_PHONE_LANDSCAPE_HORIZONTAL_GUTTER = 32

export type NativeCreationAction = 'project' | 'channel' | 'website' | 'agent' | 'ticket' | 'message'

export type NativeSafeAreaInsets = {
  bottom: number
  top: number
}

// A badge count per section; a section the admin has not reported reads as 0
// (see native-shell-presentation.ts `attentionBadges`).
export type NativeAttentionBadges = Partial<Record<TabKey, number>>

type NativeTabRoute = {
  image?: string
  badge?: string
  key: string
  preventsDefault?: boolean
  role?: 'search'
  title: string
}

export type NativeTabNavigationState = {
  index: number
  routes: NativeTabRoute[]
}

// The shell's own picture of what the WebView is currently showing, built
// entirely from the latest `nessie:screen` bridge message — never from
// matching its `path` against a copy of the admin's routing table. `type`
// here is the screen's own node type (root/detail/nested/tabHost/flow), as
// opposed to the bridge message's `type` field, which is always the fixed
// discriminant `'nessie:screen'`.
export type LastKnownScreen = {
  depth: number
  hasBack: boolean
  section: TabKey
  title: string
  type: ScreenType
}

// Before the first `nessie:screen` message of a cold start arrives: the
// Channels tab, treated as a root with nothing to go back to.
export const DEFAULT_LAST_KNOWN_SCREEN: LastKnownScreen = {
  depth: 0,
  hasBack: false,
  section: DEFAULT_TAB_KEY,
  title: '',
  type: 'root',
}

/** A stack transition the bar runs alongside — see native-shell-message.ts. */
export type NativeScreenBarTransition = {
  direction: 'back' | 'forward'
  durationMs: number
  from: string
  to: string
}

export const isAuthGateRoute = (path: string): boolean =>
  path.startsWith('/login') || path.startsWith('/bootstrap')

const PREPARED_MESSAGE_RE = /^\/comms\/outbox\/[^/?#]+/u

/**
 * A task that takes the whole phone: composing a new message, or reading and editing one an agent
 * prepared. A tablet keeps its navigation, because its list stays beside the message.
 */
export const isFullScreenTaskRoute = (path: string, tablet: boolean): boolean =>
  path === '/channels/new' || (!tablet && PREPARED_MESSAGE_RE.test(path))

/** Every native phone keeps one band from sign-in through every stack layer. */
export const shouldShowNativeScreenBar = (input: {
  isIpad: boolean
  pastAuthGate: boolean
}): boolean => !input.isIpad && input.pastAuthGate

/** The floating creation control belongs to the visible Channels menu only. */
export const shouldShowNativePhoneCreationControl = (input: {
  bandShowing: boolean
  isTabRoot: boolean
  leading: ScreenBarLeading | null
  // The native stack owns its root/detail state. Null selects the WebView descriptor.
  nativeChannelsRoot: boolean | null
  section: TabKey
  showTabBar: boolean
  split: boolean
  suspended: boolean
}): boolean => input.showTabBar && !input.suspended && (
  input.nativeChannelsRoot ?? (input.bandShowing && !input.split
    && input.isTabRoot && input.section === 'channels' && input.leading?.kind === 'team')
)

export const getNativePhoneHeaderHeight = (landscape: boolean): number =>
  landscape ? NATIVE_PHONE_LANDSCAPE_HEADER_HEIGHT : NATIVE_PHONE_MENU_HEADER_HEIGHT

/**
 * Where the floating native phone actions sit above the bottom chrome.
 *
 * Android's dock is taller than the iPhone's bar and raised off the safe area,
 * so it needs its own exact answer — and that answer changes with orientation,
 * because the landscape pill is shorter and sits nearer the floor. Taking it
 * from `androidDockGeometry` is what keeps the creation control resting on the
 * dock after a rotation instead of hovering where the portrait pill used to
 * end. `landscape` is the dock's own orientation, not the admitted iOS
 * large-phone landscape lane, which never applies to Android; iOS ignores it,
 * since the system bar it clears is one height everywhere.
 */
export const getNativePhoneBottomChromeClearance = (
  platform: 'android' | 'ios',
  landscape: boolean,
): number => {
  if (platform !== 'android') return IPHONE_TAB_BAR_HEIGHT
  const dock = androidDockGeometry(landscape)
  return dock.height + dock.bottomGap
}

/**
 * The native frame, not a DOM selector, owns the top unsafe edge. The iPhone
 * WebView deliberately reaches beneath the translucent native tab bar; the
 * injected web CSS clears the last scrollable item above that overlay.
 */
export const getNativeWebviewFrameInsets = (input: {
  ipadChromeTop: number
  isIpad: boolean
  nativePhoneHeaderHeight: number
  platform: string
  safeArea: NativeSafeAreaInsets
  // `shouldShowNativeScreenBar`'s answer — the band, not its contents. On
  // iOS this is constant past the auth gate, which is what keeps the frame
  // still while the stack animates.
  showNativeScreenBar: boolean
  showTabBar: boolean
}): NativeSafeAreaInsets => {
  const top = input.isIpad && input.showTabBar
    ? getIpadContentTop(input.ipadChromeTop)
    : input.platform === 'ios' || input.platform === 'android'
      ? input.safeArea.top + (input.showNativeScreenBar ? input.nativePhoneHeaderHeight : 0)
      : 0
  // Nobody's frame stops short at the bottom. The iPhone reaches under its
  // translucent tab bar, and the Android WebView reaches under its floating
  // dock and the hidden system bars behind it — a frame that ended at the
  // safe-area inset instead left the page a taskbar's height short, with the
  // dock floating in the gap and every full-height column stopping above it.
  // What the *page* keeps clear is a separate value it is told
  // (`androidDockContentClearance`), spent by the admin's own selectors.
  const bottom = 0

  return { top, bottom }
}

export const createNativeTabNavigationState = (
  index: number,
  badges: NativeAttentionBadges,
  titles?: Partial<Record<TabKey, string>>,
  tabs = TABS,
): NativeTabNavigationState => ({
  index,
  routes: tabs.map((tab: TabDef) => {
    const value = badges[tab.key] ?? 0
    return {
      key: tab.key,
      title: tabs === TABS ? titles?.[tab.key] ?? tab.title : tab.title,
      role: tab.role,
      badge: value > 0 ? String(value) : undefined,
    }
  }),
})
