import { parseYaml } from '@nessie/wireframes'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const sitemapRoutes = (files: Record<string, string>): Record<string, unknown>[] => {
  const source = files['content/sitemap.yaml']
  if (!source) return []
  const sitemap = object(parseYaml(source, 'sitemap.yaml'))
  const routes = object(sitemap.sitemap).routes ?? sitemap.routes
  return (Array.isArray(routes) ? routes : []).map(object)
}

/** Every route id a package names, which is what the engine needs to draw a link to it. */
export const packageRouteIds = (files: Record<string, string>): string[] =>
  sitemapRoutes(files).flatMap(route => typeof route.id === 'string' ? [route.id] : [])

/** The file that renders a route of this package, or undefined when the route belongs elsewhere. */
export const packageRouteFile = (files: Record<string, string>, routeId: string): string | undefined => {
  const route = sitemapRoutes(files).find(entry => entry.id === routeId)
  const pageId = typeof route?.page === 'string' ? route.page : undefined
  if (!pageId) return undefined
  return Object.keys(files).find(path => path.startsWith('content/pages/')
    && /\.ya?ml$/u.test(path) && object(parseYaml(files[path]!, path)).id === pageId)
}

/** A sibling shares its folder, so its address differs from this one in the last segment only. */
export const siblingDocumentPath = (pathname: string, packageId: string, siblingId: string): string | undefined => {
  const suffix = `/${encodeURIComponent(packageId)}`
  return pathname.endsWith(suffix) ? `${pathname.slice(0, -suffix.length)}/${encodeURIComponent(siblingId)}` : undefined
}
