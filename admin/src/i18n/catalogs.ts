import type { Language } from './languages'
import { translationNamespaces, type TranslationNamespace } from './namespaces'

export type LocaleCatalog = Record<TranslationNamespace, unknown>

// One dynamic import per language, so the bundler emits one chunk per locale
// and a page downloads only the language it shows. Nothing in the app may
// import a locale's `catalog` statically: that would put it back into the
// entry bundle, which is how all seven came to be 59 % of it.
export const catalogLoaders = {
  'en-GB': () => import('./locales/en-GB/catalog'),
  'en-US': () => import('./locales/en-US/catalog'),
  'cs': () => import('./locales/cs/catalog'),
  'de': () => import('./locales/de/catalog'),
  'fr': () => import('./locales/fr/catalog'),
  'it': () => import('./locales/it/catalog'),
  'es': () => import('./locales/es/catalog'),
} satisfies Record<Language, () => Promise<{ default: LocaleCatalog }>>

export { translationNamespaces }
