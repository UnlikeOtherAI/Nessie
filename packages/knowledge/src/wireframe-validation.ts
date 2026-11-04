import { parseProject, renderProject } from '@nessie/wireframes'
import type { DocumentPackage } from '@nessie/schemas'

/** Reject YAML aliases/cycles and excessively deep trees before rendering. */
const assertBoundedTree = (value: unknown, ancestors: Set<object>, budget: { left: number }, depth = 0): void => {
  if (--budget.left < 0 || depth > 48) throw new Error('Wireframe structure is too large or too deeply nested')
  if (value === null || typeof value !== 'object') return
  if (ancestors.has(value)) throw new Error('Wireframe YAML must not contain recursive aliases')
  ancestors.add(value)
  for (const child of Object.values(value)) assertBoundedTree(child, ancestors, budget, depth + 1)
  ancestors.delete(value)
}

export const validateWireframePackage = (content: DocumentPackage): void => {
  const files = Object.fromEntries(Object.entries(content.files).map(([path, body]) => [path.slice(8), body]))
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
  renderProject(files, { mode: content.settings.mode })
}
