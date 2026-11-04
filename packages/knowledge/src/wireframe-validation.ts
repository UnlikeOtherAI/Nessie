import { parseProject, renderProject } from '@nessie/wireframes'
import type { DocumentPackage } from '@nessie/schemas'

/** Reject YAML aliases/cycles and excessively deep trees before rendering. */
const assertBoundedTree = (value: unknown, ancestors: Set<object>, budget: { left: number }, depth = 0): void => {
  if (--budget.left < 0 || depth > 48) throw new Error('Wireframe structure is too large or too deeply nested')
  if (value === null || typeof value !== 'object') return
  if (ancestors.has(value)) throw new Error('Wireframe YAML must not contain recursive aliases')
  ancestors.add(value)
  for (const [key, child] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('Unsafe wireframe property')
    assertBoundedTree(child, ancestors, budget, depth + 1)
  }
  ancestors.delete(value)
}

/** Bound component expansion before the renderer materializes reused trees. */
const assertBoundedExpansion = (
  roots: unknown[], componentsDocument: Record<string, unknown> | null, pages: number,
) => {
  const components = componentsDocument?.components
  const definitions = components && typeof components === 'object' && !Array.isArray(components)
    ? components as Record<string, unknown> : {}
  const memo = new Map<string, number>()
  const visiting = new Set<string>()
  const cost = (value: unknown): number => {
    if (!value || typeof value !== 'object') return 1
    const node = value as Record<string, unknown>
    let size = 1
    if (typeof node.use === 'string') {
      const id = node.use
      if (visiting.has(id)) throw new Error('Circular wireframe component reference')
      if (!memo.has(id)) {
        if (!Object.hasOwn(definitions, id)) throw new Error(`Unknown component: ${id}`)
        visiting.add(id)
        memo.set(id, cost(definitions[id]))
        visiting.delete(id)
      }
      size += memo.get(id) ?? 0
    }
    for (const child of Object.values(node)) {
      size += cost(child)
      if (size > 50_000) throw new Error('Expanded wireframe is too large')
    }
    return size
  }
  const total = roots.reduce<number>((sum, root) => sum + cost(root), 0)
  if (total * Math.max(1, pages) > 200_000) throw new Error('Expanded wireframe package is too large')
}

export const validateWireframePackage = (content: DocumentPackage): void => {
  const files = Object.fromEntries(Object.entries(content.files).map(([path, body]) => [path.slice(8), body]))
  const identities = new Set<string>()
  for (const [path, body] of Object.entries(files)) {
    const { documentMap: single } = parseProject({ [path]: body })
    const keys = [
      ...(['manifest', 'sitemap', 'templates', 'components'] as const).filter(kind => single[kind]),
      ...[...single.pages.keys()].map(id => `page:${id}`),
      ...[...single.datasets.keys()].map(id => `dataset:${id}`),
    ]
    const key = keys[0]
    if (keys.length !== 1 || !key) throw new Error(`Unrecognized wireframe document: ${path}`)
    if (path.startsWith('pages/') !== (single.pages.size === 1)) {
      throw new Error('Page documents must live under content/pages/')
    }
    if (identities.has(key)) throw new Error(`Duplicate wireframe document: ${key}`)
    identities.add(key)
  }
  const parsed = parseProject(files)
  const { documentMap } = parsed
  const pages = Object.keys(files).filter((path) => path.startsWith('pages/'))
  if (parsed.pageIds.length !== pages.length) {
    throw new Error('Each page file needs documentType: page and its own unique id')
  }
  const budget = { left: 50_000 }
  const roots = [documentMap.manifest, documentMap.sitemap, documentMap.templates, documentMap.components,
    ...documentMap.pages.values(), ...documentMap.datasets.values()]
  for (const root of roots) assertBoundedTree(root, new Set(), budget)
  if (!documentMap.manifest || !documentMap.sitemap || !documentMap.templates) {
    throw new Error('A wireframe package needs manifest, sitemap and templates documents')
  }
  assertBoundedExpansion(roots, documentMap.components, parsed.pageIds.length)
  renderProject(files, { mode: content.settings.mode })
}
