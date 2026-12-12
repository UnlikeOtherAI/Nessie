import { ApiClientError } from '@nessie/client-core'
import { RETAINED_IMPORT_TOOL_OPERATIONS } from '@nessie/schemas'
import { retainedImportToolFixture, retainedToolIds } from '../../test/support/retained-import-tool-fixture'

// Reuse the routed computer screen, real facade, page registry and native/hosted dispatcher.
await import('../session-webmcp/fixture')
const executorId = '11111111-0000-4000-8000-000000000001'
const fixture = retainedImportToolFixture(executorId)
const previous = window.fetch
window.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw, location.origin)
  if (!url.pathname.startsWith('/api/v1/executors/retained-t3-import/')) return previous(input, init)
  const path = url.pathname + url.search
  try {
    const method = init?.method ?? 'GET'
    const data = method === 'POST' ? await fixture.api.post(path, JSON.parse(String(init?.body)))
      : method === 'DELETE' ? await fixture.api.delete(path) : await fixture.api.get(path)
    return new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } })
  } catch (error) {
    if (!(error instanceof ApiClientError)) throw error
    return new Response(JSON.stringify({ error: { code: error.code, message: 'Canonical fixture refusal' } }),
      { status: error.status, headers: { 'content-type': 'application/json' } })
  }
}
Object.assign(window, { retainedToolFixture: {
  ids: { ...retainedToolIds, executor: executorId }, request: fixture.request,
  names: Object.fromEntries(RETAINED_IMPORT_TOOL_OPERATIONS.map(row => [row.method, row.name])),
  lose: fixture.lose, deny: fixture.deny, calls: fixture.calls,
} })
