import assert from 'node:assert/strict'

/** Keep unknown transport contracts and React errors visible in Clients proofs. */
export const strictClientsFixture = (fixture) => {
  const unknown = []
  const respond = fixture.respond.bind(fixture)
  fixture.respond = async (route, request) => {
    try { return await respond(route, request) } catch (error) {
      unknown.push({ method: request.method(), url: request.url(), error: String(error) })
      console.error('Unknown Clients request', unknown.at(-1))
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    }
  }
  return { fixture, unknown }
}

export const observeClientsPage = (page) => {
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return
    const text = message.text()
    const expectedHttp = [401, 403, 404, 503].some((status) => text ===
      `Failed to load resource: the server responded with a status of ${status} (${status === 503
        ? 'Service Unavailable' : status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : 'Unauthorized'})`)
    if (!expectedHttp && (message.type() === 'error' || /React|react|Warning:/.test(text))) errors.push(text)
  })
  return errors
}

export const assertClientsProof = (proof, errors) => {
  assert.deepEqual(proof.unknown, [], 'unknown Clients requests')
  assert.deepEqual(proof.fixture.shell?.unhandled ?? proof.fixture.unhandled, [], 'unknown shell requests')
  assert.deepEqual(errors, [], 'browser and React errors')
}
