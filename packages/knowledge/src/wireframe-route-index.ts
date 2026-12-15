import { parseDocumentPackage, type WireframeRouteIndex } from '@nessie/schemas'
import { parseYaml } from '@nessie/wireframes'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const readYaml = (source: string, path: string): Record<string, unknown> => {
  try { return object(parseYaml(source, path)) } catch { return {} }
}

export const wireframeRouteIndex = (body: string | null | undefined): WireframeRouteIndex['routes'] => {
  if (!body) return []
  let files: Record<string, string>
  try { files = parseDocumentPackage(body).files } catch { return [] }
  const sitemapPath = 'content/sitemap.yaml'
  const source = files[sitemapPath]
  if (!source) return []
  const sitemap = readYaml(source, sitemapPath)
  const routes = object(sitemap.sitemap).routes ?? sitemap.routes
  if (!Array.isArray(routes)) return []

  const pages = new Set<string>()
  const namedRoutes = new Map<string, string | undefined>()
  for (const entry of routes) {
    const { id, page } = object(entry)
    if (typeof id !== 'string' || namedRoutes.has(id)) continue
    const pageId = typeof page === 'string' && page ? page : undefined
    namedRoutes.set(id, pageId)
    if (pageId) pages.add(pageId)
  }
  const pageFiles = new Map<string, string>()
  for (const [path, yaml] of Object.entries(files)) {
    if (!pages.size) break
    if (!path.startsWith('content/pages/') || !/\.ya?ml$/u.test(path)) continue
    const { id } = readYaml(yaml, path)
    if (typeof id === 'string' && pages.delete(id)) pageFiles.set(id, path)
  }
  return Array.from(namedRoutes, ([id, page]) => ({ id, file: page ? pageFiles.get(page) ?? null : null }))
}
