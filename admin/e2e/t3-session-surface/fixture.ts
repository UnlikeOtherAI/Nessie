import { activateTeamContent } from '../../src/lib/team-content-context'

// Client storage partition only. The existing Dev fixture supplies synthetic API responses.
activateTeamContent({ apiOrigin: window.location.origin, userId: 'session-detail-fixture',
  organizationId: 'detail-fixture-org', teamId: 'detail-fixture-team' })
await import('../dev/fixture')

const query = new URLSearchParams(window.location.search)
const fixtureFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw, window.location.origin)
  if (url.pathname.includes('/coding-sessions/')) {
    const counts = JSON.parse(sessionStorage.getItem('detail-read-calls') ?? '[]') as string[]
    counts.push(url.pathname + url.search)
    sessionStorage.setItem('detail-read-calls', JSON.stringify(counts))
    const detail = /^\/api\/v1\/executors\/([^/]+)\/coding-sessions\/([^/]+)\/detail(?:\/connect)?$/u.exec(url.pathname)
    if (query.has('t3') && detail?.[1] && detail[2]) {
      const mode = query.get('t3')
      if (mode === 'denied' || (mode === 'connectDenied' && url.pathname.endsWith('/connect'))) {
        return Response.json({ error: { code: 'T3_ENVIRONMENT_NOT_FOUND', message: 'Not found' } }, { status: 404 })
      }
      const identity = { executorId: decodeURIComponent(detail[1]), sessionId: decodeURIComponent(detail[2]), source: 't3',
        environmentId: 'environment:一/%2F', threadId: 'mcp:vlákno/一%2F',
        physicalRootKey: 'synthetic-root', captureGeneration: 'synthetic-capture' }
      if (mode === 'mismatch') identity.sessionId = 'a53da143-a17d-42d1-82bc-93421dc861b4'
      return Response.json({ data: mode === 'connectDenied' ? {
        state: 'connectable', identity, routeKey: 'synthetic-route',
        authorizationExpiresAt: new Date(Date.now() + 60_000).toISOString(),
        credentialScope: { kind: 'thread_read', environmentId: identity.environmentId, threadId: identity.threadId },
      } : { state: 'unavailable', identity, reason: mode === 'offline' ? 'offline' : 'source_unavailable' } })
    }
  }
  const response = await fixtureFetch(input, init)
  if (url.pathname.endsWith('/actions') && init?.body) {
    const body = JSON.parse(String(init.body)) as { id: string; kind: string; message?: string }
    const calls = JSON.parse(sessionStorage.getItem('detail-fixture-calls') ?? '[]') as typeof body[]
    calls.push(body)
    sessionStorage.setItem('detail-fixture-calls', JSON.stringify(calls))
    if (query.get('responseLoss') === '1' && !sessionStorage.getItem('detail-fixture-lost')) {
      sessionStorage.setItem('detail-fixture-lost', '1')
      throw new TypeError('Synthetic response loss after acceptance')
    }
  }
  return response
}
