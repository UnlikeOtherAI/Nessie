import { assertComponentExpansion, parseProject, parseYaml, renderProject } from '@nessie/wireframes'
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

export const validateWireframePackage = (content: DocumentPackage): void => {
  const files = Object.fromEntries(Object.entries(content.files).map(([path, body]) => [path.slice(8), body]))
  const identities = new Set<string>()
  const budget = { left: 50_000 }
  const moduleIds = new Map<string, string[]>()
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
    if (kind === 'components') moduleIds.set(path, Object.keys(object(document.components)))
    const key = ['page', 'dataset'].includes(String(kind)) ? `${kind}:${id}`
      : kind === 'components' ? (/^components\//iu.test(path) ? `components:${path}` : 'components') : String(kind)
    if (identities.has(key)) throw new Error(`Duplicate wireframe document: ${key}`)
    identities.add(key)
  }
  const { documentMap, pageIds } = parseProject(files)
  if (!documentMap.manifest || !documentMap.sitemap || !documentMap.templates) {
    throw new Error('A wireframe package needs manifest, sitemap and templates documents')
  }
  const resolvedBudget = { left: 200_000 }
  let total = 0
  for (const [path, definitions] of documentMap.componentRegistriesByFile ?? []) {
    assertBoundedTree(definitions, new Set(), resolvedBudget)
    total += assertComponentExpansion((moduleIds.get(path) ?? []).map(id => definitions[id]), definitions)
    if (total > 200_000) throw new Error('Expanded wireframe package is too large')
  }
  for (const id of pageIds) {
    const components = documentMap.componentRegistriesByPage?.get(id) ?? object(documentMap.components?.components)
    assertBoundedTree(components, new Set(), resolvedBudget)
    total += assertComponentExpansion([documentMap.templates, documentMap.pages.get(id)], components)
    if (total > 200_000) throw new Error('Expanded wireframe package is too large')
  }
  renderProject(files, { mode: content.settings.mode })
}
