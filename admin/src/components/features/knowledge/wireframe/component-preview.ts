import { assertComponentExpansion, parseProject, parseYaml, renderProject } from '@nessie/wireframes'
import type { RenderedWireframe } from './package-render'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** Preview the real module through the engine without writing synthetic files to the package. */
export const componentPreview = (project: RenderedWireframe, path: string): {
  project: RenderedWireframe; pageId: string
} | null => {
  const source = project.content.files[path]
  if (!source) return null
  const module = object(parseYaml(source, path))
  if (module.documentType !== 'components' || !Object.keys(object(module.components)).length) return null
  const files = Object.fromEntries(Object.entries(project.content.files).map(([name, body]) => [name.slice(8), body]))
  const unique = (base: string, occupied: (value: string) => boolean) => {
    let value = base; while (occupied(value)) value += '_preview'; return value
  }
  const registry = project.parsed.documentMap.componentRegistriesByFile?.get(path.slice(8))
  if (!registry) throw new Error('The selected component module is unavailable')
  assertComponentExpansion(registry.componentIds.map(id => registry.components[id]), registry.components)
  const alias = registry.namespace
  const pageId = unique('nessie_preview', value => project.parsed.documentMap.pages.has(value) || Object.hasOwn(files, `pages/${value}.yaml`))
  const templatesEntry = Object.entries(files).find(([name]) => object(parseYaml(files[name]!)).documentType === 'templates')
  if (!templatesEntry) return null
  const templates = object(parseYaml(templatesEntry[1]))
  const definitions = object(templates.templates)
  const templateId = unique('nessie_preview', value => Object.hasOwn(definitions, value))
  files[templatesEntry[0]] = JSON.stringify({ ...templates, templates: { ...definitions,
    [templateId]: { layout: { type: 'stack', gap: 16, padding: 24 }, regions: [{ id: 'body', kind: 'slot' }] } } })
  files[`pages/${pageId}.yaml`] = JSON.stringify({ documentType: 'page', specVersion: '1.1', id: pageId,
    imports: { [alias]: `../${path.slice(8)}` }, page: { template: templateId, viewport: { device: 'web' },
      slots: [{ slotId: 'body', content: Object.keys(object(module.components)).map((id, index) =>
        ({ id: `preview_${index}`, use: `${alias}.${id}` })) }] } })
  const parsed = parseProject(files)
  const components = parsed.documentMap.componentRegistriesByPage?.get(pageId)
  if (!components) throw new Error('The component preview registry is unavailable')
  const template = object(object(parsed.documentMap.templates).templates)[templateId]
  assertComponentExpansion([parsed.documentMap.pages.get(pageId), template], components)
  return { pageId, project: { ...project, parsed,
    rendered: renderProject(files, { mode: project.content.settings.mode }) } }
}
