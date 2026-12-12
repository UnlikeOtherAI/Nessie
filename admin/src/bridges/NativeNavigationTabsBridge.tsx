import { useEffect } from 'react'
import type { SectionDestination } from '../lib/interface/catalogue.generated'
import { useMainNavigation } from '../navigation/useMainNavigation'
import { isReactNativeWebView, NATIVE_SHELL_INFO_EVENT, readNativeShellInfo } from '../lib/native-shell'
import { nativeTabsForShell } from '../navigation/native-tabs-compat'

/** Read the same team cache as settings and the visible navigation. */
export const NativeNavigationTabsBridge = () => {
  const items = useMainNavigation()
  const entries = JSON.stringify(items.map(item => item.destination))
  useEffect(() => {
    if (!isReactNativeWebView()) return undefined
    // The shell's own list of sections arrives with its info, which can follow
    // the first publish; each publish reads it afresh.
    const publish = () => {
      const listed = JSON.parse(entries) as SectionDestination[]
      const tabs = nativeTabsForShell(listed, readNativeShellInfo()?.screenSections)
        .map(({ id, path, title }) => ({ id, path, title }))
      ;(window as Window & {
        ReactNativeWebView?: { postMessage: (value: string) => void }
      }).ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:navigation-tabs', tabs }))
    }
    publish()
    window.addEventListener(NATIVE_SHELL_INFO_EVENT, publish)
    return () => window.removeEventListener(NATIVE_SHELL_INFO_EVENT, publish)
  }, [entries])
  return null
}
