import type { NativeLocale } from '../../i18n/native'

/**
 * Compact written-help words extracted from `admin/src/i18n/locales` by
 * `mobile/scripts/help-words.ts`. Only the active language is loaded on demand,
 * avoiding bundling all 203 full Admin locale JSON files (~5.5 MB).
 */
type LocaleHelpCatalog = Record<string, Record<string, unknown>>

const LOADERS: Record<NativeLocale, () => LocaleHelpCatalog> = {
  'en-GB': () => require('./help-words/en-GB.generated.json') as LocaleHelpCatalog,
  'en-US': () => require('./help-words/en-US.generated.json') as LocaleHelpCatalog,
  cs: () => require('./help-words/cs.generated.json') as LocaleHelpCatalog,
  de: () => require('./help-words/de.generated.json') as LocaleHelpCatalog,
  es: () => require('./help-words/es.generated.json') as LocaleHelpCatalog,
  fr: () => require('./help-words/fr.generated.json') as LocaleHelpCatalog,
  it: () => require('./help-words/it.generated.json') as LocaleHelpCatalog,
}

let cachedLocale: NativeLocale | null = null
let cachedCatalog: LocaleHelpCatalog | null = null

export const releaseHelpCatalogCache = (): void => {
  cachedLocale = null
  cachedCatalog = null
}

export const helpCatalog = (locale: NativeLocale) => (namespace: string): unknown => {
  if (cachedLocale !== locale || cachedCatalog === null) {
    cachedCatalog = LOADERS[locale]()
    cachedLocale = locale
  }
  const found = cachedCatalog[namespace]
  if (found === undefined) throw new Error(`The app carries no ./${locale}/${namespace}.json.`)
  return found
}
