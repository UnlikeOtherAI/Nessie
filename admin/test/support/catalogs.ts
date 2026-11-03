import type { Language } from '../../src/i18n/languages'
import type { LocaleCatalog } from '../../src/i18n/catalogs'
import enGB from '../../src/i18n/locales/en-GB/catalog.js'
import enUS from '../../src/i18n/locales/en-US/catalog.js'
import cs from '../../src/i18n/locales/cs/catalog.js'
import de from '../../src/i18n/locales/de/catalog.js'
import fr from '../../src/i18n/locales/fr/catalog.js'
import it from '../../src/i18n/locales/it/catalog.js'
import es from '../../src/i18n/locales/es/catalog.js'

export { translationNamespaces } from '../../src/i18n/namespaces.js'

/**
 * Every language at once, for tests that compare catalogs. The app itself
 * loads one language at a time through `loadCatalog`.
 */
export const catalogs = {
  'en-GB': enGB,
  'en-US': enUS,
  'cs': cs,
  'de': de,
  'fr': fr,
  'it': it,
  'es': es,
} satisfies Record<Language, LocaleCatalog>
