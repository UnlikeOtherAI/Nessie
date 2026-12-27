import { requireOptionalNativeModule } from 'expo-modules-core'
import type { NativeLocale } from '../../i18n/native'

type HelpPagesModule = {
  readHelpNamespace?(locale: string, namespace: string): string | null
}

let cachedLocale: NativeLocale | null = null
const cache = new Map<string, unknown>()

/** Drops parsed help namespaces on memory pressure or backgrounding. */
export const releaseHelpCatalogCache = (): void => {
  cachedLocale = null
  cache.clear()
}

/**
 * Android packages the help locale JSONs as compressed APK assets (`page-copy.gradle`)
 * instead of embedding 5.5 MB of admin locale JSON in `index.android.bundle`.
 * Only the single active namespace is read when a person opens written help.
 */
export const helpCatalog = (locale: NativeLocale) => (namespace: string): unknown => {
  if (cachedLocale !== locale) {
    cachedLocale = locale
    cache.clear()
  }
  if (cache.has(namespace)) return cache.get(namespace)
  const pages = requireOptionalNativeModule<HelpPagesModule>('NessieAndroidPages')
  const raw = pages?.readHelpNamespace?.(locale, namespace)
  if (!raw) throw new Error(`The app carries no ./${locale}/${namespace}.json.`)
  const parsed: unknown = JSON.parse(raw)
  cache.set(namespace, parsed)
  return parsed
}
