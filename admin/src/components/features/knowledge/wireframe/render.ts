import { extractAppStateDefaults, extractPageStateDefaults, parseProject, parseYaml, renderProject } from '@nessie/wireframes'
import wireframeRuntimeUrl from '@nessie/wireframes/runtime.js?url'
import { parseDocumentPackage } from '@nessie/schemas'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export const renderWireframePackage = (body: string) => {
  const content = parseDocumentPackage(body)
  const files = Object.fromEntries(Object.entries(content.files).map(([path, source]) => [path.slice(8), source]))
  const parsed = parseProject(files)
  const rendered = renderProject(files, { mode: content.settings.mode })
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
  return { content, parsed, rendered, routePages, paths, defaultPage }
}

export type RenderedWireframe = ReturnType<typeof renderWireframePackage>

/** No package-supplied executable code or network access crosses into the preview. */
export const wireframePreviewHtml = (project: RenderedWireframe, pageId: string): string => {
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
    if (project.routePages.has(link.getAttribute('data-wf-route-target') ?? '')) link.setAttribute('href', '#')
  }
  const runtimeUrl = new URL(wireframeRuntimeUrl, window.location.href).href
  const policy = document.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = `default-src 'none'; script-src ${runtimeUrl}; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`
  document.head.prepend(policy)
  const style = document.createElement('style')
  style.textContent = project.rendered.css + '\nhtml,body{min-height:100%;margin:0}body{overflow:auto}'
  document.head.append(style)
  const script = document.createElement('script')
  const routeId = [...project.routePages].find(([, page]) => page === pageId)?.[0] ?? pageId
  document.documentElement.setAttribute('data-wireframe-context', JSON.stringify({ routeId,
    routeTable: Object.fromEntries([...project.routePages.keys()].map(id => [id, '#'])),
    appStateDefaults: extractAppStateDefaults(project.parsed.documentMap),
    pageStateDefaults: extractPageStateDefaults(project.parsed.documentMap, pageId), platform: 'web',
  }))
  script.src = runtimeUrl
  document.body.append(script)
  return '<!doctype html>\n' + document.documentElement.outerHTML
}
