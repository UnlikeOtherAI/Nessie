import type { Language } from './languages'
import { translationNamespaces, type TranslationNamespace } from './namespaces'
import enGB from './locales/en-GB/catalog'
import enUS from './locales/en-US/catalog'
import cs from './locales/cs/catalog'
import de from './locales/de/catalog'
import fr from './locales/fr/catalog'
import it from './locales/it/catalog'
import es from './locales/es/catalog'

export const catalogs = {
  'en-GB': enGB,
  'en-US': enUS,
  'cs': cs,
  'de': de,
  'fr': fr,
  'it': it,
  'es': es,
} satisfies Record<Language, Record<TranslationNamespace, unknown>>

export { translationNamespaces }
