import { useEffect } from 'react'
import { useSectionFeatures } from '../providers/useSectionFeatures'
import { useNavLabel } from '../navigation/useNavLabel'
import { isReactNativeWebView, NATIVE_SHELL_INFO_EVENT } from '../lib/native-shell'

/** Read the same team cache as settings and the visible navigation. */
export const NativeNavigationTabsBridge = () => {
  const { items } = useSectionFeatures()
  const label = useNavLabel()
  const payload = JSON.stringify({ type: 'nessie:navigation-tabs', tabs: items.map(item => ({
    id: item.id, path: item.to, title: label(item.id, item.label),
  })) })
  useEffect(() => {
    if (!isReactNativeWebView()) return undefined
    const publish = () => (window as Window & {
      ReactNativeWebView?: { postMessage: (value: string) => void }
    }).ReactNativeWebView?.postMessage(payload)
    publish()
    window.addEventListener(NATIVE_SHELL_INFO_EVENT, publish)
    return () => window.removeEventListener(NATIVE_SHELL_INFO_EVENT, publish)
  }, [payload])
  return null
}
