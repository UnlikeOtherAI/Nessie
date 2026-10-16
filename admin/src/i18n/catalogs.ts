import type { Language } from './languages'
export type TranslationCatalog = typeof import('./locales/en-GB/catalog').default

// One boundary per language keeps the feature-owned namespace registries typed
// without transferring every language before the first screen can render.
export const catalogLoaders = {
  'en-GB': () => import('./locales/en-GB/catalog'),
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
