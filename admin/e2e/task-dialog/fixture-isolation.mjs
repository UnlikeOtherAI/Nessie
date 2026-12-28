import assert from 'node:assert/strict'

/** A runner-owned context can contain other app state when it opens a ticket fixture. */
export const watchTicketFixture = async (page) => {
  const authRequests = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/auth/')) authRequests.push(pathname)
  })
  await page.addInitScript(() => {
    if (!location.pathname.startsWith('/e2e/task-dialog/')) return
    localStorage.setItem('ticket-proof:other-draft', 'kept')
    sessionStorage.setItem('ticket-proof:other-tab-state', 'kept')
    window.ticketProofLanguage = localStorage.getItem('nessie.language')
  })
  return async () => {
    assert.deepEqual(await page.evaluate(() => [
      localStorage.getItem('ticket-proof:other-draft'),
      sessionStorage.getItem('ticket-proof:other-tab-state'),
      localStorage.getItem('nessie.language') === window.ticketProofLanguage,
    ]), ['kept', 'kept', true])
    assert.deepEqual(authRequests, [], 'a mock ticket must never restore a browser session')
  }
}
