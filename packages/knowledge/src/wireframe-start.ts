import { parseYaml } from '@nessie/wireframes'
import { applyPackageDelta, type DocumentPackage, type PackageDelta } from '@nessie/schemas'

/** Where `starterWireframe` puts the one page of a new wireframe. */
const START = 'content/pages/home.yaml'
const SITEMAP = 'content/sitemap.yaml'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []

const isEmptyPage = (document: Record<string, unknown>): boolean => {
  const slots = list(object(document.page).slots)
  return slots.length > 0 && slots.every((slot) => {
    const { content } = object(slot)
    return Array.isArray(content) && content.length === 0
  })
}

/**
 * A new wireframe has one empty page. A designer that calls its first page
 * something else leaves that one behind, first in the list and with nothing on
 * it, or refuses its own save by taking away the template it stands in. When no
 * route leads to the empty page any more, the change takes it along.
 */
export const withoutEmptyStart = (content: DocumentPackage, delta: PackageDelta): PackageDelta => {
  const start = content.files[START]
  if (start === undefined) return delta
  try {
    const next = applyPackageDelta(content, delta)
    const document = object(parseYaml(start, START))
    if (next.files[START] !== start || !isEmptyPage(document)) return delta
    const sitemap = object(parseYaml(next.files[SITEMAP] ?? '', SITEMAP))
    const routes = list(object(sitemap.sitemap).routes ?? sitemap.routes).map((route) => object(route).page)
    if (routes.length === 0 || routes.includes(document.id)) return delta
    return { ...delta, operations: [...delta.operations, { type: 'delete_file', path: START }] }
  } catch {
    // It cannot be applied or read as it stands, and its save says why.
    return delta
  }
}
