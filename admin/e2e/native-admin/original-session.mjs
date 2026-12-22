import assert from 'node:assert/strict'

export async function checkOriginalSession({ page, base, fixtures, tap, visible, notice }) {
  const executorId = fixtures.agent.id
  const sessionId = fixtures.page.id
  const path = '/api/v1/executors/' + executorId + '/coding-sessions/' + sessionId
  const target = base + '/admin/computers/' + executorId + '/sessions/' + sessionId
  const calls = []
  const identity = { source: 't3', executorId, sessionId, environmentId: 'proof', threadId: 'proof-thread',
    captureGeneration: null, physicalRootKey: null }
  let mismatch = true
  await page.route('**' + path + '/**', route => {
    const url = new URL(route.request().url())
    calls.push([url.pathname, url.searchParams.get('sourceHint')])
    const data = mismatch ? { state: 'native', identity: { executorId, sessionId, source: 'codex' } }
      : { state: 'unavailable', identity, reason: 'offline' }
    return route.fulfill({ json: { data } })
  })
  await page.goto(target + '?source=t3')
  await visible('retry')
  const screen = () => page.evaluate(() => window.probe.screen)
  assert.equal((await screen()).sessionView, undefined)
  assert.equal((await screen()).items[0].tone, 'danger')
  const initialRequests = calls.length
  assert.ok(initialRequests > 0)
  mismatch = false
  await tap('retry')
  await page.waitForFunction(() => window.probe.screen.items?.some(item => item.id === 'unavailable'
    && item.tone === 'warning'))
  assert.ok(!JSON.stringify(await screen()).includes(identity.threadId))
  assert.equal(calls.length, initialRequests + 1)
  assert.ok(calls.every(([url, hint]) => url === path + '/detail' && hint === 't3'))
  await page.goto(target)
  await visible('retry')
  assert.equal((await screen()).items[0].tone, 'warning')
  assert.deepEqual(calls.at(-1), [path + '/detail', null])
  assert.ok(calls.every(([url]) => url === path + '/detail'))

  const directory = '/api/v1/executors/executor-sessions/catalog'
  const reads = []
  const environmentId = identity.environmentId
  const environment = { executorId, environmentId, label: 'Studio', availability: 'offline' }
  await page.route('**' + directory + '?**', route => route.fulfill({ json: { data: {
    sections: [{ source: 't3', availability: 'directory', environments: [environment] }],
  } } }))
  await page.route('**' + directory + '/t3?**', route => {
    const query = new URL(route.request().url()).searchParams
    reads.push([query.get('executorId'), query.get('environmentId'), query.get('view')])
    return route.fulfill({ json: { data: { state: 'offline' } } })
  })
  await page.route('**/api/v1/executors?**', route => route.fulfill({ json: { data: [] } }))
  // The server has switched off non-T3 listings. A saved filter cannot hide the directory.
  await page.goto(base + '/admin/computers/sessions?source=codex')
  await tap(JSON.stringify([executorId, environmentId]))
  await notice('retry')
  assert.deepEqual(reads.at(-1), [executorId, environmentId, 'active'])
  await tap('view', 'archive')
  await notice('retry')
  assert.deepEqual(reads.at(-1), [executorId, environmentId, 'archive'])
  await tap('close')
  await tap('import')
  await notice('empty')
  assert.equal((await screen()).sessionView, 'catalog')
  await tap('exit-panel')
  await page.waitForFunction(() => !window.probe.screen.sheet)
}
