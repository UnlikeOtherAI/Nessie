import { holdNativeChromeSuspended, holdNativeDetail } from './full-bleed-layers'

const attribute = 'data-nessie-native-interface-foreground'
let owners = 0

export const nativeInterfaceOwnsForeground = () => owners > 0

/** A native screen or sheet covers the WebView without a browser overlay. */
export const holdNativeInterfaceForeground = (coverage: 'viewport' | 'detail' = 'viewport'): (() => void) => {
  // The agent registry watches DOM changes to retire its current references.
  if (owners++ === 0) document.body.setAttribute(attribute, '')
  const releaseChrome = coverage === 'detail' ? holdNativeDetail() : holdNativeChromeSuspended()
  let released = false
  return () => {
    if (released) return
    released = true
    owners--
    if (!owners) document.body.removeAttribute(attribute)
    releaseChrome()
  }
}
