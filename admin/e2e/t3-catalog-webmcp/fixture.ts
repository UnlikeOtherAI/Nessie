import { T3_CATALOG_TOOL_OPERATIONS, T3CatalogQuerySchema } from '@nessie/schemas/t3-session/catalog'
import { catalogTarget, catalogToolInput, catalogToolPage } from '../../test/support/t3-catalog-tool-fixture'

// Mount the actual routed Computer/Sessions surface, canonical facade, page
// registry and native/hosted dispatcher. Only HTTP authority answers are synthetic.
await import('../session-webmcp/fixture')
const previous = window.fetch
let unavailable: 'denied' | 'offline' | 'stale' | 'unavailable' | null = null
let loseNext = false
let title: string | undefined
const calls: string[] = []
window.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw, location.origin)
  if (url.pathname === '/api/v1/executors/executor-sessions/catalog/t3') {
    calls.push(url.pathname + url.search)
    if (loseNext) { loseNext = false; throw new Error('Synthetic catalog response loss') }
    const query = T3CatalogQuerySchema.parse(Object.fromEntries(url.searchParams))
    if (unavailable) return Response.json({ data: { state: unavailable } })
    const page = catalogToolPage(query, title)
    title = undefined
    return Response.json({ data: page })
  }
  if (url.pathname !== '/api/v1/executors/executor-sessions/catalog') return previous(input, init)
  const response = await previous(input, init)
  const envelope = await response.json()
  envelope.data.sections = envelope.data.sections.map((section: { source: string }) => section.source !== 't3'
    ? section : { source: 't3', availability: 'directory', environments: [{ ...catalogTarget,
      label: 'Original source fixture', availability: 'transport_unbound' }] })
  return Response.json(envelope)
}
Object.assign(window, { t3CatalogToolFixture: {
  target: catalogTarget, calls,
  operations: T3_CATALOG_TOOL_OPERATIONS.map(operation => ({ name: operation.name,
    input: catalogToolInput(operation), kind: operation.kind, receipt: operation.receipt })),
  refuse: (state: typeof unavailable) => { unavailable = state },
  lose: () => { loseNext = true }, large: () => { title = '原'.repeat(60_000) },
} })
