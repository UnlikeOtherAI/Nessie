import { parseYaml } from '@nessie/wireframes'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** The file that renders a route of this package, or undefined when the route belongs elsewhere. */
export const packageRouteFile = (files: Record<string, string>, routeId: string): string | undefined => {
  const source = files['content/sitemap.yaml']
  if (!source) return undefined
  const sitemap = object(parseYaml(source, 'sitemap.yaml'))
  const routes = object(sitemap.sitemap).routes ?? sitemap.routes
  const route = (Array.isArray(routes) ? routes : []).map(object).find(entry => entry.id === routeId)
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
