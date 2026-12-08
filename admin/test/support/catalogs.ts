import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGUAGES, type Language } from '../../src/i18n/languages.js'
import type { LocaleCatalog } from '../../src/i18n/catalogs.js'
import type { ScopedNamespace, TranslationNamespace } from '../../src/i18n/namespaces.js'

export { translationNamespaces } from '../../src/i18n/namespaces.js'

export interface CatalogTree {
  readonly [key: string]: string & CatalogTree
}

export type TestLocaleCatalog =
  Record<TranslationNamespace, CatalogTree> & Partial<Record<ScopedNamespace, CatalogTree>>

const localesRoot = join(dirname(fileURLToPath(import.meta.url)), '../../src/i18n/locales')

const readLocaleCatalog = (locale: Language): TestLocaleCatalog => {
  const directory = join(localesRoot, locale)
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort()
  return Object.fromEntries(files.map((file) => [
    file.slice(0, -'.json'.length),
    JSON.parse(readFileSync(join(directory, file), 'utf8')) as CatalogTree,
  ])) as TestLocaleCatalog
}

/**
 * Every language at once, for tests that compare catalogs. The app itself
 * loads one language at a time through `loadCatalog`.
 */
export const catalogs = Object.fromEntries(
  LANGUAGES.map(({ code }) => [code, readLocaleCatalog(code)]),
) as Record<Language, TestLocaleCatalog> satisfies Record<Language, LocaleCatalog>
