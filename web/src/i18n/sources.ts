// Where the bundler finds the catalogs. Imported once, by each entry point,
// before anything renders. Every other module reads catalogs through
// `catalog.ts` and `paths.tsx`, which is what lets them run under a test.

import { registerCatalogs, type CatalogLoaders } from './catalog'
import { registerRouteSegments, type SegmentMaps } from './paths'

registerCatalogs(
  import.meta.glob(['./locales/*/*.json', '!./locales/*/routes.json'], { import: 'default' }) as CatalogLoaders,
)
registerRouteSegments(
  import.meta.glob('./locales/*/routes.json', { eager: true, import: 'default' }) as SegmentMaps,
)
