import { useEffect } from 'react'
import { useSectionFeatures } from '../navigation/useSectionFeatures'
import { useNavLabel } from '../navigation/useNavLabel'
import { isReactNativeWebView, NATIVE_SHELL_INFO_EVENT } from '../lib/native-shell'

/** The same resolved destinations drive browser chrome and the native renderer. */
export const useNavigationTabsBridge = (): void => {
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
}
