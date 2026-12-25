import { extractAppStateDefaults, extractPageStateDefaults, parseProject, parseYaml, renderProject } from '@nessie/wireframes'
import { parseDocumentPackage, type DocumentPackage } from '@nessie/schemas/document-package'
import { STUB, withExternalRoutes } from './external-routes'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** A package drawn by its engine. The web preview and the native apps share it; it needs no browser. */
export const renderWireframePackage = (body: string, siblingRoutes: readonly string[] = []) =>
  renderWireframe(parseDocumentPackage(body), siblingRoutes)

export const renderWireframe = (content: DocumentPackage, siblingRoutes: readonly string[] = []) => {
  const files = Object.fromEntries(Object.entries(content.files).map(([path, source]) => [path.slice(8), source]))
  const parsed = parseProject(files)
  const stands = withExternalRoutes(files, parsed, siblingRoutes)
  const rendered = renderProject(stands.files, { mode: content.settings.mode })
  for (const id of stands.ids) rendered.pages.delete(STUB + id)
  const sitemap = object(parsed.documentMap.sitemap)
  const routes = object(sitemap.sitemap).routes ?? sitemap.routes
  const routePages = new Map<string, string>()
  let defaultPage: string | undefined
  for (const route of Array.isArray(routes) ? routes : []) {
    const value = object(route)
    if (typeof value.id === 'string' && typeof value.page === 'string' && rendered.pages.has(value.page)) {
      routePages.set(value.id, value.page)
      if (value.path === '/') defaultPage = value.page
    }
  }
  const paths = new Map<string, string>()
  for (const [path, source] of Object.entries(content.files)) {
    if (!path.startsWith('content/pages/')) continue
    const document = object(parseYaml(source, path))
    if (document.documentType === 'page' && typeof document.id === 'string') paths.set(document.id.trim(), path)
  }
  defaultPage ??= routePages.values().next().value ?? rendered.pages.keys().next().value
  return { content, parsed, rendered, routePages, paths, defaultPage, siblingRoutes: new Set(stands.ids) }
}

export type RenderedWireframe = ReturnType<typeof renderWireframe>

/** What a page's script starts from: its own route and what the package remembers at first. */
export const wireframePageContext = (project: RenderedWireframe, pageId: string) => ({
  routeId: [...project.routePages].find(([, page]) => page === pageId)?.[0] ?? pageId,
  appStateDefaults: extractAppStateDefaults(project.parsed.documentMap),
  pageStateDefaults: extractPageStateDefaults(project.parsed.documentMap, pageId),
})
