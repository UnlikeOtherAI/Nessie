import i18n, { type BackendModule, type ResourceKey } from 'i18next'
import { initReactI18next } from 'react-i18next'
import { catalogLoaders, translationNamespaces } from './catalogs'
import {
  DEFAULT_LANGUAGE, LANGUAGES, isLanguage, languageFromCountry, languageFromInterface, type Language,
} from './languages'
import { readPendingLanguage } from './locale-cookie'
import type { TranslationNamespace } from './namespaces'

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
 * i18next asks this for each (language, namespace) it needs: at init for the
 * starting language, and inside `changeLanguage` for the next one, which
 * switches only once the catalogue has arrived. Every caller of
 * `changeLanguage` therefore gets lazy loading without knowing about it.
 */
const localeCatalogBackend: BackendModule = {
  type: 'backend',
  init: () => undefined,
  read: (language, namespace, callback) => {
    if (!isLanguage(language)) {
      callback(new Error(`No catalogue for language ${language}`), false)
      return
    }
    catalogLoaders[language]().then(
      ({ default: catalog }) => callback(null, catalog[namespace as TranslationNamespace] as ResourceKey),
      (error: unknown) => callback(error instanceof Error ? error : new Error(String(error)), false),
    )
  },
}

export const initializeLocalization = async (): Promise<unknown> => {
  if (i18n.isInitialized) return
  const initial = await chooseInitialLanguage(
    readPendingLanguage(), readStoredLanguage(), interfaceLanguages(), lookupCountry,
  )
  // Resolves once every namespace of the starting language is in the store, so
  // the first render never shows a key. There is deliberately no fallback
  // language: `pnpm lint:translations` rejects a catalogue missing any key, and
  // a fallback would make every non-British reader download two catalogues.
  return i18n.use(localeCatalogBackend).use(initReactI18next).init({
    lng: initial,
    supportedLngs: LANGUAGES.map(({ code }) => code),
    // `en-GB` is a catalogue of its own; never also ask for a bare `en`.
    load: 'currentOnly',
    fallbackLng: false,
    // Start loading inside `init` rather than on the next tick. A
    // `cloneInstance` inherits this, so a clone over already-loaded languages
    // is ready as soon as it is made, as it was when every catalogue was inline.
    initAsync: false,
    defaultNS: 'accountMenu',
    ns: [...translationNamespaces],
    interpolation: { escapeValue: false },
    returnNull: false,
  })
}

export default i18n
