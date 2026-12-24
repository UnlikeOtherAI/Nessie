import { extractAppStateDefaults, extractPageStateDefaults, parseProject, parseYaml, renderProject } from '@nessie/wireframes'
import wireframeRuntimeUrl from '@nessie/wireframes/runtime.js?url'
import { parseDocumentPackage, type DocumentPackage } from '@nessie/schemas'
import { STUB, withExternalRoutes } from './external-routes'
import { drawWireframeIcons, type WireframeIcons } from './wireframe-icons'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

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

/**
 * The engine draws every website page 1280 pixels wide. Here it takes the
 * width there is, as a browser window would, down to a width its columns can
 * still stand in; a phone shows that smaller rather than cut off.
 */
const FLUID_PAGE = `html,body{min-height:100%;margin:0}body{overflow:auto}
.wf-page[style*="width:1280px"]{width:100%!important;min-width:600px;min-height:100vh!important}
@media(max-width:599px){.wf-page[style*="width:1280px"]{min-height:154vh!important}html:has(.wf-page[style*="width:1280px"]){zoom:.65}}`

/** No package-supplied executable code or network access crosses into the preview. */
export const wireframePreviewHtml = (
  project: RenderedWireframe, pageId: string, icons: WireframeIcons = {},
): string => {
  const source = project.rendered.pages.get(pageId)
  if (!source) throw new Error('The selected wireframe page is unavailable')
  const document = new DOMParser().parseFromString(source, 'text/html')
  document.querySelectorAll('script,iframe,object,embed,base,meta,link').forEach(node => node.remove())
  for (const element of document.querySelectorAll('*')) {
    for (const attr of [...element.attributes]) {
      if (/^on/iu.test(attr.name) || ['href', 'xlink:href', 'srcdoc', 'action', 'formaction', 'target'].includes(attr.name)) {
        element.removeAttribute(attr.name)
      }
    }
  }
  // Engine navigation anchors stay keyboard reachable without exposing file or network URLs.
  for (const link of document.querySelectorAll('a[data-wf-route-target]')) {
    const target = link.getAttribute('data-wf-route-target') ?? ''
    if (project.routePages.has(target) || project.siblingRoutes.has(target)) link.setAttribute('href', '#')
  }
  drawWireframeIcons(document, icons)
  const runtimeUrl = new URL(wireframeRuntimeUrl, window.location.href).href
  const policy = document.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = `default-src 'none'; script-src ${runtimeUrl}; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`
  document.head.prepend(policy)
  const style = document.createElement('style')
  style.textContent = `${project.rendered.css}\n${FLUID_PAGE}`
  document.head.append(style)
  const script = document.createElement('script')
  const routeId = [...project.routePages].find(([, page]) => page === pageId)?.[0] ?? pageId
  document.documentElement.setAttribute('data-wireframe-context', JSON.stringify({ routeId,
    routeTable: Object.fromEntries([...project.routePages.keys(), ...project.siblingRoutes].map(id => [id, '#'])),
    appStateDefaults: extractAppStateDefaults(project.parsed.documentMap),
    pageStateDefaults: extractPageStateDefaults(project.parsed.documentMap, pageId), platform: 'web',
  }))
  script.src = runtimeUrl
  document.body.append(script)
  return '<!doctype html>\n' + document.documentElement.outerHTML
}

/** The same preview, opened this far down. The runtime reads it (`packages/wireframes/build.mjs`). */
export const startPreviewAt = (html: string, top: number): string =>
  top > 0 ? html.replace('<html', `<html data-wireframe-scroll="${Math.round(top)}"`) : html
