import assert from 'node:assert/strict'

/** A runner-owned context can contain other app state before opening a fixture. */
export const watchFixtureIsolation = async (page, fixture) => {
  const authRequests = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/auth/')) authRequests.push(pathname)
  })
  await page.addInitScript((path) => {
    if (!location.pathname.startsWith(path)) return
    localStorage.setItem('fixture-proof:other-draft', 'kept')
    sessionStorage.setItem('fixture-proof:other-tab-state', 'kept')
    window.fixtureProofLanguage = localStorage.getItem('nessie.language')
    window.fixtureProofSignedIn = 'nessie.admin.token' in localStorage
  }, `/e2e/${fixture}/`)
  return async () => {
    assert.deepEqual(await page.evaluate(() => [
      localStorage.getItem('fixture-proof:other-draft'),
      sessionStorage.getItem('fixture-proof:other-tab-state'),
      localStorage.getItem('nessie.language') === window.fixtureProofLanguage,
      ('nessie.admin.token' in localStorage) === window.fixtureProofSignedIn,
    ]), ['kept', 'kept', true, true])
    assert.deepEqual(authRequests, [], 'a fixture must never restore a browser session')
  }
}
