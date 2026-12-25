import wireframeRuntimeUrl from '@nessie/wireframes/runtime.js?url'
import { wireframePageContext, type RenderedWireframe } from './package-render'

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
    const target = link.getAttribute('data-wf-route-target') ?? ''
    if (project.routePages.has(target) || project.siblingRoutes.has(target)) link.setAttribute('href', '#')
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
  document.documentElement.setAttribute('data-wireframe-context', JSON.stringify({
    ...wireframePageContext(project, pageId), platform: 'web',
    routeTable: Object.fromEntries([...project.routePages.keys(), ...project.siblingRoutes].map(id => [id, '#'])),
  }))
  script.src = runtimeUrl
  document.body.append(script)
  return '<!doctype html>\n' + document.documentElement.outerHTML
}
