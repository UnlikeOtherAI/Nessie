// Catalogs for tests: the same JSON files the bundler serves, read from disk
// and registered the way `src/i18n/sources.ts` does in the browser. British
// English is loaded up front, so a component under test renders without
// suspending.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  allNamespaces, loadedNamespace, loadNamespaces, registerCatalogs, type CatalogLoaders, type CopyGetter,
} from '../../src/i18n/catalog'
import { registerRouteSegments, type SegmentMaps } from '../../src/i18n/paths'

const root = join(import.meta.dirname, '..', '..', 'src', 'i18n', 'locales')
const loaders: CatalogLoaders = {}
const segments: SegmentMaps = {}

for (const locale of readdirSync(root)) {
  for (const file of readdirSync(join(root, locale))) {
    const key = `./locales/${locale}/${file}`
    const read = () => JSON.parse(readFileSync(join(root, locale, file), 'utf8')) as Record<string, string>
    if (file === 'routes.json') segments[key] = read()
    else loaders[key] = () => Promise.resolve(read())
  }
}

registerCatalogs(loaders)
registerRouteSegments(segments)
await loadNamespaces('en-gb', allNamespaces())

/** British English, for asserting on what a page says. */
export const englishCopy: CopyGetter = (namespace) => loadedNamespace('en-gb', namespace)!
