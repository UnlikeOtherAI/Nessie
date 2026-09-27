import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { catalogs, translationNamespaces } from './catalogs'
import { DEFAULT_LANGUAGE, isLanguage, languageFromCountry, languageFromInterface, type Language } from './languages'
import { readPendingLanguage } from './locale-cookie'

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

export const initializeLocalization = async (): Promise<unknown> => {
  if (i18n.isInitialized) return
  const initial = await chooseInitialLanguage(
    readPendingLanguage(), readStoredLanguage(), interfaceLanguages(), lookupCountry,
  )
  return i18n.use(initReactI18next).init({
    resources: catalogs,
    lng: initial,
    fallbackLng: DEFAULT_LANGUAGE,
    defaultNS: 'accountMenu',
    ns: [...translationNamespaces],
    interpolation: { escapeValue: false },
    returnNull: false,
  })
}

export default i18n
