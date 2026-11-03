// Every locale's source catalogue, for tests that compare words across
// languages. The app never imports this: it loads one language at a time
// through `src/i18n/catalogs.ts`.
import enGB from '../../src/i18n/locales/en-GB/catalog'
import enUS from '../../src/i18n/locales/en-US/catalog'
import cs from '../../src/i18n/locales/cs/catalog'
import de from '../../src/i18n/locales/de/catalog'
import fr from '../../src/i18n/locales/fr/catalog'
import it from '../../src/i18n/locales/it/catalog'
import es from '../../src/i18n/locales/es/catalog'
import type { LocaleCatalog } from '../../src/i18n/catalogs'
import type { Language } from '../../src/i18n/languages'

export const catalogs = {
  'en-GB': enGB,
  'en-US': enUS,
  'cs': cs,
  'de': de,
  'fr': fr,
  'it': it,
  'es': es,
} satisfies Record<Language, LocaleCatalog>
