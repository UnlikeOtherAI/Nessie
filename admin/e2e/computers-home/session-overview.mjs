import assert from 'node:assert/strict'

// Drive the real all-computers page in the session fixture, with no native
// sections and no retained directory, as on a newly created team.
export const checkSessionOverview = async (page, admin) => {
  const url = admin + '/e2e/executor-coding-sessions/index.html?sessions=1'
  const scope = '**/api/v1/executors/**'
  let release
  const hold = new Promise(resolve => { release = resolve })
  let pending = true
  let lists = []
  const answer = async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/dev/features')) return route.fulfill({ json: { data: { otherSessions: false } } })
    if (path.endsWith('/executor-sessions/catalog')) {
      return route.fulfill({ json: { data: { sections: [{ source: 't3', availability: 'directory', environments: [] }] } } })
    }
    if (path.endsWith('/dev/machines/t3-sessions')) {
      if (pending) {
        pending = false
        await hold
        return route.fulfill({ status: 400, json: { error: { code: 'BAD_REQUEST', message: 'Read refused' } } })
      }
      return route.fulfill({ json: { data: lists } })
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } })
  }
  await page.route(scope, answer)
  const sessions = page.locator('[data-session-catalog="all"]')
  const empty = sessions.getByText('No sessions yet.', { exact: false })
  try {
    await page.goto(url, { timeout: 90_000 })
    await sessions.getByRole('status').filter({ hasText: 'Loading sessions' }).waitFor()
    assert.equal(await empty.count(), 0)
    release()
    const failed = sessions.getByRole('alert')
    await failed.getByText('Retry', { exact: true }).waitFor()
    assert.equal(await empty.count(), 0)
    await failed.getByRole('button', { name: 'Retry' }).click()
    await empty.waitFor()
    assert.equal(await failed.count(), 0)

    lists = [{ executorId: '33333333-3333-4333-8333-333333333333', label: 'Studio Mac',
      available: true, enabled: true, snapshot: null }]
    await page.reload()
    await sessions.getByText('Waiting for T3 Code.', { exact: false }).waitFor()
    assert.equal(await empty.count(), 0)
  } finally {
    release()
    await page.unroute(scope, answer)
  }
}
