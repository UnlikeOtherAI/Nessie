import { useEffect, useState } from 'react'
import { registerViewportMediaQuery, useViewport } from '../hooks/useViewport'
import {
  isReactNativeWebView,
  NATIVE_SHELL_INFO_EVENT,
  readNativeShellInfo,
  type NativeShellInfo,
} from '../lib/native-shell'
import { deriveNavigationLayout, type NavigationLayout } from './layout'
import { useNativePadStack, useNativeSplitStack } from './native-stack'

export const useNativeShellInfo = (): NativeShellInfo | null => {
  const [info, setInfo] = useState<NativeShellInfo | null>(() => readNativeShellInfo())

  useEffect(() => {
    const sync = () => setInfo(readNativeShellInfo())
    window.addEventListener(NATIVE_SHELL_INFO_EVENT, sync)
    sync()
    return () => window.removeEventListener(NATIVE_SHELL_INFO_EVENT, sync)
  }, [])

  return info
}

export const useNativeTabletToolbarApp = (): boolean => {
  const info = useNativeShellInfo()
  const padStack = useNativePadStack()
  return !padStack && isReactNativeWebView() && info?.navigation === 'sidebar' && info.tabletToolbar === true
}

/** Tablet builds use the shared web rail, including in narrow windows. */
export const useNativeTabletSidebarApp = (): boolean => {
  const info = useNativeShellInfo()
  const padStack = useNativePadStack()
  return !padStack && isReactNativeWebView() && info?.navigation === 'sidebar'
}

export const useNativeIPadApp = (): boolean => {
  const info = useNativeShellInfo()
  return isReactNativeWebView() && info?.platform === 'ios' && info.formFactor === 'ipad'
}

// An unfolded iPhone inner display gets tablet-style adjacent navigation while it
// is actually in landscape. It remains a phone native shell, including its
// bottom tab bar and Search destination, rather than becoming an iPad shell.
export const useNativeLargePhoneLandscapeApp = (): boolean => {
  const info = useNativeShellInfo()
  return isReactNativeWebView()
    && info?.platform === 'ios'
    && info.formFactor === 'large-phone-landscape'
}

// A phone WebView uses native home controls on both iOS and Android. Keep this
// form-factor distinction here rather than scattering shell checks through page
// components.
export const useNativePhoneApp = (): boolean => {
  const info = useNativeShellInfo()
  return isReactNativeWebView()
    && (info?.formFactor === 'phone' || info?.formFactor === 'large-phone-landscape')
}

// The Android shell draws a floating dock over a WebView that runs to the
// bottom of the window, which is a different bottom-edge contract from the
// iPhone's translucent tab bar — the shell publishes what the dock covers and
// the page holds only that much clear (admin/src/styles.css). The frame says
// which shell it is in; no page component asks.
export const useNativeAndroidApp = (): boolean => {
  const info = useNativeShellInfo()
  return isReactNativeWebView() && info?.platform === 'android'
}

// iOS-only controls (such as its glass conversation Back affordance) still
// need to distinguish an iPhone from an Android handset.
export const useNativeIOSPhoneApp = (): boolean => {
  const info = useNativeShellInfo()
  return isReactNativeWebView()
    && info?.platform === 'ios'
    && (info.formFactor === 'phone' || info.formFactor === 'large-phone-landscape')
}

// Below Tailwind's `md` breakpoint (768px) we treat the layout as mobile and drive
// navigation from a tab bar + hamburger drawer instead of the rail + secondary
// sidebar (the layout decides which to render; the sidebars carry no responsive
// hiding of their own). "Narrow" is `!atLeast.md` from the viewport store — a
// minimum-query complement, so there is no 767/768 fractional gap (plan §B).

// An unidentified tablet needs room in both dimensions, so rotating an ordinary
// phone cannot pin its sidebar. A known iPad needs only the width: its wrapper
// shortens the WebView for the keyboard, and using that height would switch the
// navigation tree mid-focus, remount the editor and dismiss the keyboard. Narrow
// Split View still gets the drawer. Both facts live in the viewport store.
const TABLET_MIN_QUERY = '(min-width: 600px) and (min-height: 600px)'
registerViewportMediaQuery('tabletMin', TABLET_MIN_QUERY)
registerViewportMediaQuery('tabletWidth', '(min-width: 600px)')

const useTabletViewport = (): boolean => {
  const viewport = useViewport()
  const nativeIPad = useNativeIPadApp()
  const tabletSidebar = useNativeTabletSidebarApp()
  return (nativeIPad || tabletSidebar ? viewport.media?.tabletWidth : viewport.media?.tabletMin) ?? false
}

// Tablet sidebar builds keep the shared rail even in narrow multitasking windows.
// Phone shells and narrow web viewports keep their existing tab presentation.
export const useMobileLayout = (): boolean => {
  const narrow = !useViewport().atLeast.md
  const tabletSidebar = useNativeTabletSidebarApp()
  return !tabletSidebar && (narrow || isReactNativeWebView())
}

// True on a tablet (e.g. iPad) running the native shell: the native tab bar replaces
// the rail, but the screen is wide enough to keep the secondary sidebar pinned open
// rather than behind a hamburger drawer.
export const useTabletShell = (): boolean => {
  const tablet = useTabletViewport()
  const largePhoneLandscape = useNativeLargePhoneLandscapeApp()
  return isReactNativeWebView() && (tablet || largePhoneLandscape)
}

// The navigation layout (docs/navigation/overview.md §5): one stack over the whole
// content region, or a pinned list column beside detail stacks. This is the
// single composition of shell probes × viewport bands; every hook here reads
// its probes unconditionally, so crossing a band between renders never
// changes the hook count (React error #310).
export const useNavigationLayout = (): NavigationLayout => {
  const viewport = useViewport()
  const tabletMin = useTabletViewport()
  const largePhoneLandscape = useNativeLargePhoneLandscapeApp()
  // An iPad that draws the list column itself gives the page the detail
  // column alone, at any window width: the page is always two columns there.
  const padStack = useNativePadStack()
  return deriveNavigationLayout({
    narrow: !viewport.atLeast.md,
    tabletMin: tabletMin || padStack,
    reactNativeWebView: isReactNativeWebView(),
    largePhoneLandscape,
  })
}

// Phone layout: the narrow hamburger-drawer experience. It survives only as
// the implementation of `navigation === 'single'`; new code reads
// useNavigationLayout() directly.
export const usePhoneLayout = (): boolean => useNavigationLayout() === 'single'

// Native phone stacks have one bar on iOS and Android; split layouts keep web
// headers, except on an iPad whose shell draws the detail column's bar itself.
export const useNativeScreenBar = (): boolean => {
  const nativePhone = useNativePhoneApp()
  const layout = useNavigationLayout()
  const splitStack = useNativeSplitStack()
  return splitStack || (nativePhone && layout === 'single')
}
