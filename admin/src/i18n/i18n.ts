import i18n, { type BackendModule, type InitOptions, type ResourceKey } from 'i18next'
import { initReactI18next } from 'react-i18next'
import { loadCatalog } from './catalogs'
import { translationNamespaces } from './namespaces'
import {
  DEFAULT_LANGUAGE, LANGUAGES, isLanguage, languageFromCountry, languageFromInterface, type Language,
} from './languages'
import { readPendingLanguage } from './locale-cookie'
import { namespaceScope } from './interface-languages'

export const LANGUAGE_STORAGE_KEY = 'nessie.language'

const readStoredLanguage = (): string | null => {
  try {
    return window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
  } catch {
    return null
  }
}

const interfaceLanguages = (): string[] => {
  if (typeof navigator === 'undefined') return []
  try {
    const locales = navigator.languages?.filter(Boolean) ?? []
    return locales.length ? locales : navigator.language ? [navigator.language] : []
  } catch {
    return []
  }
}

const lookupCountry = async (): Promise<unknown> => {
  if (typeof window === 'undefined') return null
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 1_500)
  try {
    // The endpoint uses the requesting device's IP; no IP is read or stored by Nessie.
    const response = await fetch('https://get.geojs.io/v1/ip/country.json', {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    if (!response.ok) return null
    const result: unknown = await response.json()
    return result && typeof result === 'object' && 'country' in result ? result.country : null
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

export const chooseInitialLanguage = async (
  pending: unknown,
  stored: unknown,
  locales: readonly string[],
  countryLookup: () => Promise<unknown>,
): Promise<Language> => {
  if (isLanguage(pending)) return pending
  if (isLanguage(stored)) return stored
  const interfaceLanguage = languageFromInterface(locales)
  if (interfaceLanguage) return interfaceLanguage
  return languageFromCountry(await countryLookup()) ?? DEFAULT_LANGUAGE
}

/**
 * Serves each language from its own statically emitted JSON catalog. i18next
 * asks for a language's namespaces before it switches to it, so `init` and
 * every `changeLanguage` wait for that one payload and never paint raw keys.
 */
export const catalogBackend: BackendModule = {
  type: 'backend',
  init: () => undefined,
  read: (language, namespace, callback) => {
    if (!isLanguage(language)) {
      callback(new Error(`Unsupported language ${language}`), false)
      return
    }
    // A scoped namespace (a family screen's) that this language does not have
    // is read from its interface's first language, so it never shows raw keys.
    const scope = namespaceScope(namespace)
    loadCatalog(language).then(async (catalog) => {
      const own = (catalog as Record<string, unknown>)[namespace]
      const source = scope?.languages[0]
      if (own !== undefined || !source) return own
      return ((await loadCatalog(source)) as Record<string, unknown>)[namespace]
    }).then(
      (resources) => callback(null, resources as ResourceKey),
      // A missing asset after a deploy triggers `vite:preloadError` and
      // build-freshness reload; retrying the same file would only fail again.
      (error: unknown) => callback(error instanceof Error ? error : new Error(String(error)), false),
    )
  },
}

/** The shared instance's options, for a language that `catalogBackend` loads. */
export const localizationOptions = (language: Language): InitOptions => ({
  lng: language,
  supportedLngs: LANGUAGES.map(({ code }) => code),
  // Each language is loaded alone. Translation lint keeps every catalog
  // complete against en-GB, so a second language as a fallback would only
  // double the download.
  load: 'currentOnly',
  fallbackLng: false,
  defaultNS: 'accountMenu',
  ns: [...translationNamespaces],
  interpolation: { escapeValue: false },
  returnNull: false,
})

const chooseImmediateLanguage = (
  pending: unknown,
  stored: unknown,
  locales: readonly string[],
): Language | null => {
  if (isLanguage(pending)) return pending
  if (isLanguage(stored)) return stored
  return languageFromInterface(locales)
}

export const initializeLocalization = async (): Promise<unknown> => {
  if (i18n.isInitialized) return
  const pending = readPendingLanguage()
  const stored = readStoredLanguage()
  const locales = interfaceLanguages()
  const immediate = chooseImmediateLanguage(pending, stored, locales)
  const initial = immediate ?? DEFAULT_LANGUAGE
  const result = await i18n.use(catalogBackend).use(initReactI18next).init(localizationOptions(initial))
  // Never block first paint on a third-party GeoIP lookup (up to 1.5s). When no
  // explicit, stored or browser-interface language matched, resolve country in
  // the background and switch only if the person has not already picked one.
  if (!immediate && typeof window !== 'undefined') {
    void lookupCountry().then((country) => {
      const detected = languageFromCountry(country)
      if (detected && detected !== i18n.language && !readStoredLanguage() && !readPendingLanguage()) {
        void i18n.changeLanguage(detected)
      }
    })
  }
  return result
}

export default i18n
