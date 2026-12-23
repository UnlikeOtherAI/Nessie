import { useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'

import { isAndroidNativePage } from '../../lib/native-shell'
import { isNativeFamilyRoute } from '../../navigation/native-family-routes'
import {
  useNativePadStack, useNativeSplitStack, useNativeStack, useNativeStackList,
} from '../../navigation/native-stack'

/**
 * Whether the installed Nessie Family app draws the screen the page stands on,
 * and what the page keeps of its own beneath it
 * (docs/navigation/native-shell.md → "Family screens").
 *
 * The page still owns the session and the route. For an address the build
 * advertised (`navigation/native-family-routes.ts`) it hands the screen over,
 * exactly as the work shell does for its sections: iOS pushes the native
 * screen in its stack, Android draws a Compose page over the page and reports
 * when it has painted. A link that asks for the page's own screen
 * (`interfaceChatPresenter: 'web'`, sent by a native screen's "open in the
 * page") gets it.
 */
export const useFamilyNativeScreen = (phoneLayout: boolean) => {
  const location = useLocation()
  const address = location.pathname + location.search
  const splitStack = useNativeSplitStack() && !phoneLayout
  const padStack = useNativePadStack() && !phoneLayout
  const nativeStack = useNativeStack() && (phoneLayout || splitStack)
  const [painted, setPainted] = useState<string | null>(null)
  const state = location.state as { interfaceChatPresenter?: unknown } | null
  const asked = !location.hash && state?.interfaceChatPresenter !== 'web'
  const android = asked && isAndroidNativePage(address)
  const shown = android || (asked && (phoneLayout || splitStack) && isNativeFamilyRoute(address))
  // A native screen pushed over a web one keeps that web screen mounted beneath it.
  const webMounted = useRef(false)
  const keepWeb = nativeStack && shown && webMounted.current
  useLayoutEffect(() => {
    if (!phoneLayout && !splitStack) webMounted.current = false
    else if (!shown) webMounted.current = true
  }, [phoneLayout, shown, splitStack])
  // A family section has no list column of its own: an iPad shows the sections there.
  useNativeStackList(padStack ? null : undefined)
  return {
    address,
    android,
    /** The page's own screen is not drawn: the native one stands alone. */
    alone: shown && !keepWeb && (!android || painted === location.key),
    /** The page's stack keeps what it shows while the native screen is on top. */
    frozen: shown && !android,
    setPainted,
    shown,
  }
}
