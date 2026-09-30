import { isCurrentTeamContent, readTeamContentContext, subscribeTeamContent } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { SHELL_LAYER_KEY } from '@nessie/screen-bar'
import { useLocation } from 'react-router-dom'
import { isReactNativeWebView } from '../../lib/native-shell'
import { useNativeScreenBar, useNativeShellInfo, usePhoneLayout } from '../../navigation/mobile-shell'
import {
  onScreenTransition,
  sameScreenBar,
  screenBarFor,
  performScreenBarAction,
  performScreenBarBack,
  useCurrentScreenBar,
  type ScreenBar,
} from '../../navigation/screen-bar'
import {
  applyScreen,
  describeScreen,
  sameScreen,
  useScreenTitle,
  type ScreenMessage,
} from '../../navigation/screen'
import { usePhoneNavigation } from './PhoneNavigationProvider'
import { useLocalBackSnapshot } from '../../navigation/LocalBackContext'
import { nativeTabRoot } from '../../navigation/native-tab-roots'
import { isNativeTabSection, nativeScreenForShell, type NativeTabSection } from '../../navigation/native-screen-compat'

type NativePhoneWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieNativeBack?: (generation?: string) => void
  __nessieScreenBarAction?: (layerKey: string, id: string, itemId?: string, contentGeneration?: string) => void
  __nessieScreenBarBack?: (layerKey: string, contentGeneration?: string) => void
  __nessieSelectTab?: (path: string, generation?: string) => void
}

// The admin-owned seam between the shared phone navigation ledger and the
// native shell. It reports back-state per route only while the phone layout
// owns the chrome (a tablet keeps its own toolbar and hardware-Back default),
// and it exposes the two native entry points — hardware Back and native tab
// taps — onto the same decisions the on-screen controls make. The generic
// NativeShellBridge keeps owning the plain navigate/transport/theme plumbing;
// this bridge deliberately touches nothing but phone navigation.
export const NativePhoneNavigationBridge = () => {
  const context = useTeamContentContext()
  useLayoutEffect(() => {
    ;(window as NativePhoneWindow).ReactNativeWebView?.postMessage(JSON.stringify({
      type: 'nessie:screen-bar', contentGeneration: context.generation, layerKey: null, bar: null,
    }))
  }, [context])
  const location = useLocation()
  const navigation = usePhoneNavigation()
  const localBack = useLocalBackSnapshot()?.active ?? null
  const phoneLayout = usePhoneLayout()
  const nativePhone = isReactNativeWebView() && phoneLayout
  // One native screen bar on both phone platforms; split layouts keep web headers.
  const nativeScreenBar = useNativeScreenBar()
  const nativeShellInfo = useNativeShellInfo()
  const { bar, layerKey } = useCurrentScreenBar()
  // The store revision includes the independent tablet shell publisher.
  const shellBar = screenBarFor(SHELL_LAYER_KEY)?.bar ?? null
  // The resolver's answer for the current location: an owner, a route
  // parent, or nothing. Re-read whenever the route or the registry changes.
  const hasBack = navigation?.hasBack() ?? false
  // The title the screen's own header published for this exact route.
  const screenTitle = useScreenTitle(location.pathname)

  // Post the LATEST consumable back state for the current route. Posts are
  // not gated on the native phone layout: the mobile shell decides
  // consumption (Android phones only) and needs fresh state at every route —
  // including on the tablet layout, where a stale `true` would otherwise
  // linger after the layout flips.
  useEffect(() => {
    if (!isReactNativeWebView()) return
    ;(window as NativePhoneWindow).ReactNativeWebView?.postMessage(
      JSON.stringify({
        type: 'nessie:back-state',
        contentGeneration: context.generation,
        hasBackDepth: nativePhone && hasBack,
      }),
    )
  }, [context, hasBack, localBack, nativePhone, location.pathname])

  // `nessie:screen` — what screen the person is on, so the shell stops
  // re-deriving the tab from a hand-copied prefix list and can name the
  // screen in its own chrome (docs/navigation/overview.md §9/§10, plan §4.16).
  // `section`, `screenType` and `depth` come off the surface registry,
  // `hasBack` off the one Back resolver, and `title` off the rendered header.
  // Posted on every settled change of any field, never on a re-render that
  // changes none. `nessie:route` and `nessie:back-state` are unchanged.
  const screen = describeScreen(location.pathname, screenTitle, hasBack)
  const lastNativeTab = useRef<NativeTabSection>('channels')
  if (isNativeTabSection(screen.section)) lastNativeTab.current = screen.section
  const nativeScreen = nativeScreenForShell(screen, lastNativeTab.current, nativeShellInfo?.screenSections)
  const postedScreen = useRef<ScreenMessage | null>(null)
  useEffect(() => {
    if (sameScreen(postedScreen.current, nativeScreen)) return
    postedScreen.current = nativeScreen
    applyScreen(nativeScreen, isReactNativeWebView()
      ? (payload) => (window as NativePhoneWindow).ReactNativeWebView?.postMessage(
        JSON.stringify({ ...JSON.parse(payload), contentGeneration: context.generation }),
      )
      : null)
  }, [context, nativeScreen])

  // `nessie:screen-bar` — what the native navigation bar shows for the layer
  // the reader is standing on. Keyed by layer rather than pathname because a
  // nested stage never changes the pathname and two screens can share one
  // route (screen-bar.ts). Posted only when something visible changed: the
  // handlers inside the descriptor are rebuilt every render and are compared
  // out by `sameScreenBar`.
  const postedBar = useRef<{ bar: ScreenBar | null, layerKey: string | null } | null>(null)
  useEffect(() => {
    if (!isReactNativeWebView()) return
    const currentBar = nativeScreenBar ? bar : null
    const currentKey = nativeScreenBar ? layerKey : null
    const posted = postedBar.current
    if (posted && posted.layerKey === currentKey && sameScreenBar(posted.bar, currentBar)) return
    postedBar.current = { bar: currentBar, layerKey: currentKey }
    ;(window as NativePhoneWindow).ReactNativeWebView?.postMessage(
      JSON.stringify({
        type: 'nessie:screen-bar',
        contentGeneration: context.generation,
        layerKey: currentKey,
        bar: currentBar,
      }),
    )
  }, [bar, context, layerKey, nativeScreenBar])

  const postedShellBar = useRef<ScreenBar | null>(null)
  useEffect(() => {
    if (!isReactNativeWebView() || sameScreenBar(postedShellBar.current, shellBar)) return
    postedShellBar.current = shellBar
    ;(window as NativePhoneWindow).ReactNativeWebView?.postMessage(
      JSON.stringify({ type: 'nessie:screen-bar', contentGeneration: context.generation, layerKey: SHELL_LAYER_KEY, bar: shellBar }),
    )
  }, [context, shellBar])

  // `nessie:screen-transition` — the bar runs the stack's motion beside it.
  // Announced from the viewport's layout effect as the transition starts,
  // which is *before* the incoming layer has mounted and published anything:
  // the native side fills that lane when the descriptor arrives rather than
  // restarting the animation.
  useEffect(() => {
    if (!nativeScreenBar) return undefined
    return onScreenTransition((transition) => {
      ;(window as NativePhoneWindow).ReactNativeWebView?.postMessage(
        JSON.stringify({ type: 'nessie:screen-transition', ...transition, contentGeneration: context.generation }),
      )
    })
  }, [context, nativeScreenBar])

  // The bar's Back is the header's own, not the resolver's, so the native
  // chevron runs the handler the live descriptor carries rather than
  // `performBack()` — a Flow that owns its Back returns somewhere the registry
  // cannot name.
  useEffect(() => {
    const target = window as NativePhoneWindow
    target.__nessieScreenBarBack = (layer, generation) => {
      if (generation !== context.generation || !isCurrentTeamContent(context)) return
      const closed = (window as Window & { __nessieCloseScreenBarMenu?: () => boolean }).__nessieCloseScreenBarMenu?.()
      if (!closed) performScreenBarBack(layer)
    }
    target.__nessieScreenBarAction = (layer, id, itemId, generation) => {
      if (generation !== context.generation || !isCurrentTeamContent(context)) return
      ;(window as Window & { __nessieCloseScreenBarMenu?: () => void }).__nessieCloseScreenBarMenu?.()
      performScreenBarAction(layer, id, itemId)
    }
    return () => {
      delete target.__nessieScreenBarAction
      delete target.__nessieScreenBarBack
    }
  }, [context])

  // The native entry points are always present while the provider is mounted:
  // hardware Back runs the one shared performBack seam (the later local-Back
  // and interactive-gesture consumers plug into the same function), and a
  // native tab tap selects through the shared ledger, after `nativeTabRoot`
  // maps a tab address an older installed app still sends to its section's root.
  useEffect(() => {
    const target = window as NativePhoneWindow
    target.__nessieNativeBack = (generation) => {
      if (generation === context.generation && isCurrentTeamContent(context)) navigation?.performBack()
    }
    target.__nessieSelectTab = (path: string, generation) => {
      if (generation !== context.generation || !isCurrentTeamContent(context)) return
      if (typeof path === 'string' && path.startsWith('/')) {
        navigation?.selectTab(nativeTabRoot(path))
      }
    }
    return () => {
      delete target.__nessieNativeBack
      delete target.__nessieSelectTab
    }
  }, [context, navigation])

  useEffect(() => subscribeTeamContent(() => {
    ;(window as NativePhoneWindow).ReactNativeWebView?.postMessage(JSON.stringify({
      type: 'nessie:screen-bar', contentGeneration: readTeamContentContext().generation, layerKey: null, bar: null,
    }))
  }), [])

  return null
}
