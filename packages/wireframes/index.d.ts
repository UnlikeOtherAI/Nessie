/** Public contract of the pinned upstream renderer's browser entry. */
export interface RenderOptions {
  platform?: string
  basePath?: string
  mode?: 'line' | 'card'
}
export interface DocumentMap {
  manifest: Record<string, unknown> | null
  sitemap: Record<string, unknown> | null
  templates: Record<string, unknown> | null
  components: Record<string, unknown> | null
  componentRegistriesByFile?: Map<string, {
    namespace: string; componentIds: string[]; components: Record<string, unknown>
  }>
  componentRegistriesByPage?: Map<string, Record<string, unknown>>
  pages: Map<string, Record<string, unknown>>
  datasets: Map<string, Record<string, unknown>>
}
export function parseYaml(source: string, filename?: string): unknown
export function parseProject(files: Record<string, string>): {
  documentMap: DocumentMap
  pageIds: string[]
  routeIds: string[]
}
export function renderProject(files: Record<string, string>, options?: RenderOptions): {
  pages: Map<string, string>
  css: string
  js: string
  routeTable: Record<string, string>
}
export function renderPage(files: Record<string, string>, pageId: string, options?: RenderOptions): string
export function extractAppStateDefaults(documentMap: DocumentMap): Record<string, unknown>
export function extractPageStateDefaults(documentMap: DocumentMap, pageId: string): Record<string, unknown>
export function buildRuntimeJs(options: {
  routeId: string
  routeTable: Record<string, string>
  appStateDefaults: Record<string, unknown>
  pageStateDefaults: Record<string, unknown>
  platform: string
}): string

export function assertComponentExpansion(
  roots: unknown[], definitions: Record<string, unknown>, maxNodes?: number,
): number
