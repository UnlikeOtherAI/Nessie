import i18n, { type BackendModule } from 'i18next'
import { initReactI18next } from 'react-i18next'
import { defaultCatalog, loadCatalog, translationNamespaces } from './catalogs'
import { DEFAULT_LANGUAGE, LANGUAGES, isLanguage, languageFromCountry, languageFromInterface, type Language } from './languages'
import { readPendingLanguage } from './locale-cookie'

export const LANGUAGE_STORAGE_KEY = 'nessie.language'

const catalogBackend: BackendModule = {
  type: 'backend',
  init: () => undefined,
  read: (language, namespace, callback) => {
    if (!isLanguage(language) || !translationNamespaces.includes(namespace as typeof translationNamespaces[number])) {
      callback(new Error('Unsupported translation catalog'), false)
      return
    }
    void loadCatalog(language).then((catalog) => {
      callback(null, catalog[namespace as keyof typeof catalog])
    }).catch((error: unknown) => callback(error instanceof Error ? error : new Error('Unable to load translation catalog'), false))
  },
}

/** Load every namespace before a picker or account preference changes the UI. */
export const prepareLanguage = async (language: Language): Promise<void> => {
  const catalog = await loadCatalog(language)
  for (const namespace of translationNamespaces) {
    i18n.addResourceBundle(language, namespace, catalog[namespace], true, true)
  }
}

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
  await i18n.use(catalogBackend).use(initReactI18next).init({
    resources: { [DEFAULT_LANGUAGE]: defaultCatalog },
    partialBundledLanguages: true,
    lng: initial,
    supportedLngs: LANGUAGES.map(({ code }) => code),
    load: 'currentOnly',
    fallbackLng: DEFAULT_LANGUAGE,
    defaultNS: 'accountMenu',
    ns: [...translationNamespaces],
    interpolation: { escapeValue: false },
    returnNull: false,
  })
  const complete = (language: Language) => translationNamespaces.every(
    (namespace) => i18n.hasResourceBundle(language, namespace),
  )
  if (complete(initial)) return
  if (complete(DEFAULT_LANGUAGE)) {
    await i18n.changeLanguage(DEFAULT_LANGUAGE)
    return
  }
  // The error reporter is installed before initialization. Never mount a screen
  // containing raw translation keys after an unavailable first catalog load.
  throw new Error('Unable to load translation catalog')
}

export default i18n
