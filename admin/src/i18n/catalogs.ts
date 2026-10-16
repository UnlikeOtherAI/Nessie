import type { Language } from './languages'
import defaultCatalog from './locales/en-GB/catalog'

export { defaultCatalog }
export type TranslationCatalog = typeof import('./locales/en-GB/catalog').default

// The complete fallback travels with the entry so a failed selected-language
// chunk can still render usable copy. Other languages have one boundary each.
export const catalogLoaders = {
  'en-GB': () => Promise.resolve({ default: defaultCatalog }),
  'en-US': () => import('./locales/en-US/catalog'),
  'cs': () => import('./locales/cs/catalog'),
  'de': () => import('./locales/de/catalog'),
  'fr': () => import('./locales/fr/catalog'),
  'it': () => import('./locales/it/catalog'),
  'es': () => import('./locales/es/catalog'),
} satisfies Record<Language, () => Promise<{ default: TranslationCatalog }>>

const pendingCatalogs = new Map<Language, Promise<TranslationCatalog>>()

export const loadCatalog = (language: Language): Promise<TranslationCatalog> => {
  const pending = pendingCatalogs.get(language)
  if (pending) return pending
  // The module loader owns already-loaded chunks. This map only joins reads
  // in flight; clearing it also lets an unavailable chunk be retried.
  const loaded = catalogLoaders[language]().then((module) => module.default).finally(() => {
    pendingCatalogs.delete(language)
  })
  pendingCatalogs.set(language, loaded)
  return loaded
}

export { translationNamespaces } from './namespaces'
