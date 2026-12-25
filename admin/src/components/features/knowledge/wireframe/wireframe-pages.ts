import { parseYaml } from '@nessie/wireframes'

const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const field = (value: unknown, key: string): unknown =>
  value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined

/** Page IDs in the order the sitemap leads through them, which is the order a visitor meets them in. */
const visited = (files: Record<string, string>): unknown[] => {
  try {
    const sitemap = parseYaml(files['content/sitemap.yaml'] ?? '', 'content/sitemap.yaml')
    return list(field(field(sitemap, 'sitemap'), 'routes') ?? field(sitemap, 'routes')).map((route) => field(route, 'page'))
  } catch { return [] }
}

/** What a page is called: the name it gives itself, or its file's. */
export const wireframePageName = (document: unknown, path: string): string => {
  const name = field(field(document, 'page'), 'name')
  return (typeof name === 'string' ? name.trim() : '') || path.split('/').at(-1)!.replace(/\.ya?ml$/u, '')
}

/** The browsing surface exposes page names, while package files remain intact. */
export const wireframePages = (files: Record<string, string>): { path: string; name: string }[] => {
  const order = visited(files)
  const place = (id: unknown): number => {
    const index = order.indexOf(id)
    return index < 0 ? order.length : index
  }
  return Object.entries(files).filter(([path]) => path.startsWith('content/pages/') && /\.ya?ml$/u.test(path))
    .flatMap(([path, source]) => {
      const document = parseYaml(source, path)
      if (field(document, 'documentType') !== 'page') return []
      return [{ id: field(document, 'id'), name: wireframePageName(document, path), path }]
    })
    .sort((left, right) => place(left.id) - place(right.id) || (left.path < right.path ? -1 : 1))
    .map(({ name, path }) => ({ name, path }))
}

/** A wireframe with nothing on any page: only what the pages share has been drawn. */
export const isBlankWireframe = (pages: Iterable<Record<string, unknown>>): boolean =>
  [...pages].every((document) => list(field(field(document, 'page'), 'slots'))
    .every((slot) => list(field(slot, 'content')).length === 0))
