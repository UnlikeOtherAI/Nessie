import type { parseProject } from '@nessie/wireframes'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export const STUB = '__external_'

/**
 * The engine draws a link only to a route its own sitemap names. A route that lives in a sibling
 * package therefore gets an empty stand-in page here, which is dropped from the result again.
 */
export const withExternalRoutes = (files: Record<string, string>, parsed: ReturnType<typeof parseProject>,
  external: readonly string[]): { files: Record<string, string>; ids: string[] } => {
  const sitemap = object(parsed.documentMap.sitemap)
  const holder = Array.isArray(object(sitemap.sitemap).routes) ? object(sitemap.sitemap) : sitemap
  const own = Array.isArray(holder.routes) ? holder.routes : []
  const taken = new Set(own.map(route => object(route).id))
  const ids = [...new Set(external)].filter(id => !taken.has(id))
  const templates = object(parsed.documentMap.templates)
  if (!ids.length || files['sitemap.yaml'] === undefined || files['templates.yaml'] === undefined) return { files, ids: [] }
  const routes = [...own, ...ids.map(id => ({ id, path: `/__external/${id}`, page: STUB + id }))]
  const stand = (id: string) => ({ documentType: 'page', specVersion: '1.1', id: STUB + id,
    page: { id: STUB + id, template: STUB, viewport: { device: 'web' }, slots: [] } })
  return { ids, files: { ...files,
    'sitemap.yaml': JSON.stringify(holder === sitemap ? { ...sitemap, routes } : { ...sitemap, sitemap: { ...holder, routes } }),
    'templates.yaml': JSON.stringify({ ...templates, templates: { ...object(templates.templates),
      [STUB]: { layout: { type: 'stack' }, regions: [] } } }),
    ...Object.fromEntries(ids.map(id => [`pages/${STUB}${id}.yaml`, JSON.stringify(stand(id))])) } }
}
