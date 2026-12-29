import { isDesktopApp, readDesktopPlatform } from './desktop'
import { isReactNativeWebView, readNativeShellInfo } from './native-shell'
import { ProductUsage, UsagePreference, type UsagePlatform } from './product-usage'

/** Shell-owned platform facts only. A mobile browser remains web. */
export const readUsagePlatform = (): UsagePlatform | null => {
  if (isReactNativeWebView()) {
    const platform = readNativeShellInfo()?.platform
    return platform === 'android' || platform === 'ios' ? platform : null
  }
  if (isDesktopApp()) return readDesktopPlatform()
  return 'web'
}

export const usageStorageKey = (endpoint: string) => endpoint.includes('/_metrics-qa/')
  ? 'nessie.product-counts.qa.v1' : 'nessie.product-counts.v1'

// Keep failed saves visible across team switches and sign-ins in this tab. No counts live here.
const preferences = new Map<string, UsagePreference>()

export const createBrowserProductUsage = (endpoint: string, platform: UsagePlatform): ProductUsage => {
  const key = usageStorageKey(endpoint)
  const storage = preferences.get(key) ?? new UsagePreference(
    () => localStorage.getItem(key),
    value => localStorage.setItem(key, value),
  )
  preferences.set(key, storage)
  return new ProductUsage({
    endpoint,
    platform,
    now: () => performance.now(),
    today: () => {
      const date = new Date()
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    },
    storage,
    send: async (url, batch, signal) => {
      const response = await fetch(url, {
        method: 'POST', body: JSON.stringify(batch), signal,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        mode: 'cors', cache: 'no-store',
      })
      if (!response.ok) throw new Error('Product counts unavailable')
    },
  })
}
