import type { Language } from './languages'
import type { TranslationNamespace } from './namespaces'

export type LocaleCatalog = Record<TranslationNamespace, unknown>

/**
 * One dynamic import per language, so each language is its own chunk and a
 * browser downloads only the language it shows. Keep one literal import per
 * line: the translation lint reads this map to check each language's wiring.
 */
const catalogLoaders = {
  'en-GB': () => import('./locales/en-GB/catalog'),
  'en-US': () => import('./locales/en-US/catalog'),
  'cs': () => import('./locales/cs/catalog'),
  'de': () => import('./locales/de/catalog'),
  'fr': () => import('./locales/fr/catalog'),
  'it': () => import('./locales/it/catalog'),
  'es': () => import('./locales/es/catalog'),
} satisfies Record<Language, () => Promise<{ default: LocaleCatalog }>>

export const loadCatalog = async (language: Language): Promise<LocaleCatalog> =>
  (await catalogLoaders[language]()).default
