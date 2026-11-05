import { parseProject, parseYaml, renderProject } from '@nessie/wireframes'
import type { DocumentPackage } from '@nessie/schemas'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** Check source trees before imports clone or expand any content. */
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

/** Bound the actual page-specific component graph before rendering it. */
const expansionSize = (roots: unknown[], definitions: Record<string, unknown>): number => {
  const memo = new Map<string, number>()
  const visiting = new Set<string>()
  const cost = (value: unknown): number => {
    if (!value || typeof value !== 'object') return 1
    const node = value as Record<string, unknown>
    let size = 1
    if (typeof node.use === 'string') {
      const id = node.use.trim()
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
  if (total > 50_000) throw new Error('Expanded wireframe is too large')
  return total
}

export const validateWireframePackage = (content: DocumentPackage): void => {
  const files = Object.fromEntries(Object.entries(content.files).map(([path, body]) => [path.slice(8), body]))
  const identities = new Set<string>()
  const budget = { left: 50_000 }
  for (const [path, body] of Object.entries(files)) {
    const raw = parseYaml(body, path)
    assertBoundedTree(raw, new Set(), budget)
    const document = object(raw)
    const kind = document.documentType
    const id = typeof document.id === 'string' ? document.id.trim() : ''
    if (!['manifest', 'sitemap', 'templates', 'components', 'page', 'dataset'].includes(String(kind)) || !id) {
      throw new Error(`Unrecognized wireframe document: ${path}`)
    }
    if (path.startsWith('pages/') !== (kind === 'page')) {
      throw new Error('Page documents must live under content/pages/')
    }
    if (kind === 'components' && path !== 'components.yaml' && !/^components\//iu.test(path)) {
      throw new Error('Reusable component modules must live under content/components/')
    }
    const key = ['page', 'dataset'].includes(String(kind)) ? `${kind}:${id}`
      : kind === 'components' ? `components:${path}` : String(kind)
    if (identities.has(key)) throw new Error(`Duplicate wireframe document: ${key}`)
    identities.add(key)
  }
  const { documentMap, pageIds } = parseProject(files)
  if (!documentMap.manifest || !documentMap.sitemap || !documentMap.templates) {
    throw new Error('A wireframe package needs manifest, sitemap and templates documents')
  }
  const resolvedBudget = { left: 200_000 }
  let total = 0
  for (const id of pageIds) {
    const components = documentMap.componentRegistriesByPage?.get(id) ?? object(documentMap.components?.components)
    assertBoundedTree(components, new Set(), resolvedBudget)
    total += expansionSize([documentMap.templates, documentMap.pages.get(id)], components)
    if (total > 200_000) throw new Error('Expanded wireframe package is too large')
  }
  renderProject(files, { mode: content.settings.mode })
}
