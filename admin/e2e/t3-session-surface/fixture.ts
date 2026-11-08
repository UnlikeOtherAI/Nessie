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
