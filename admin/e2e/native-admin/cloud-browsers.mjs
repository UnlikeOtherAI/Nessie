import assert from 'node:assert/strict'

export async function checkCloudBrowsers({ page, tap, command, send, visible, notice, base, fixtures, platform }) {
  const address = base + '/admin/advanced/browsers'
  const root = '/api/v1/executors/browser-cloud/connections'
  const connection = { id: '77777777-7777-4777-8777-777777777777', scope: 'platform', status: 'active',
    projectId: 'proof-project', liveSessions: 0, pendingBillingSessions: 0, reconciliationSessions: 0 }
  let reads = 0
  const changes = []
  await page.route('**' + root + '**', route => {
    const request = route.request()
    if (request.method() === 'GET') {
      reads++
      return route.fulfill({ json: { data: { connections: [connection],
        billingAdministrationUrl: 'https://example.test/admin/billing' } } })
    }
    changes.push([request.method(), new URL(request.url()).pathname])
    return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'Changed.' } } })
  })
  fixtures.access.operator = false
  await page.goto(address)
  await visible('denied')
  assert.equal(reads, 0)
  fixtures.access.operator = true
  await page.goto(address)
  await visible('connect')
  assert.equal(await page.evaluate(() => window.probe.screen.items.some(row => row.id === 'billing')), platform !== 'ios')
  await tap('connect')
  await notice('browser')
  const setup = await page.evaluate(() => window.probe.screen.sheet.items.find(row => row.id === 'browser'))
  assert.equal(setup.kind, 'browserSetup')
  assert.equal(setup.project, connection.projectId)
  assert.equal('form' in setup || 'value' in setup, false)
  const saved = await command('browser')
  await send({ ...saved, value: saved.value + ':{}' })
  await notice('browser')
  const before = reads
  await send(saved)
  await visible('saved')
  await tap('disconnect')
  await notice('warning')
  await tap('cancel')
  assert.deepEqual(changes, [])
  await tap('disconnect')
  await tap('confirm')
  await notice('error')
  assert.ok(reads > before)
  assert.deepEqual(changes, [['DELETE', root + '/' + connection.id]])
  await tap('cancel')
}
