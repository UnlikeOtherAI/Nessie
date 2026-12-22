import assert from 'node:assert/strict'

export async function checkPush({ page, tap, visible, command, send, notice, base, fixtures }) {
  const address = base + '/admin/advanced/push'
  const root = '/api/v1/billing-platform/platform/push/'
  const status = { apns: { configured: false }, fcm: { configured: true, projectId: 'proof-project',
    clientEmail: 'studio@example.test', updatedAt: '2026-12-16T12:00:00Z' } }
  let reads = 0
  const writes = []
  const reply = (route, data) => route.fulfill({ json: { data } })
  const refuse = route => route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
  await page.route('**' + root + '**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === root + 'status') {
      reads++
      return reply(route, status)
    }
    writes.push(path)
    if (path === root + 'test') {
      assert.equal(request.postDataJSON().provider, 'fcm')
      if (writes.length === 1) return refuse(route)
      return reply(route, { ok: true, provider: 'fcm' })
    }
    if (path === root + 'fcm' && request.method() === 'DELETE') {
      if (writes.filter(value => value === path).length === 1) return refuse(route)
      status.fcm = { configured: false }
      return reply(route, { ok: true, provider: 'fcm' })
    }
    return route.fulfill({ status: 403 })
  })
  fixtures.access.operator = false
  await page.goto(address)
  await visible('denied')
  assert.equal(reads, 0)
  fixtures.access.operator = true
  await page.goto(address)
  await tap('apns')
  await notice('apns')
  const setup = await page.evaluate(() => window.probe.screen.sheet.items.find(row => row.id === 'apns'))
  assert.equal(setup.kind, 'pushUpload')
  assert.equal('form' in setup || 'value' in setup, false)
  const action = await command('apns')
  await send({ ...action, value: action.value + ':{}' })
  await notice('apns')
  await tap('cancel')
  await tap('fcm-remove')
  await notice('warning')
  await tap('cancel')
  assert.deepEqual(writes, [])
  const feedback = tone => page.waitForFunction(tone => !window.probe.screen.sheet &&
    window.probe.screen.items.some(row => row.id === 'fcm-feedback' && row.tone === tone), tone)
  await tap('fcm-test')
  await feedback('danger')
  await tap('fcm-test')
  await feedback('success')
  await tap('fcm-remove')
  await tap('confirm')
  await feedback('danger')
  await visible('fcm-test')
  assert.equal(status.fcm.configured, true)
  await tap('fcm-remove')
  await tap('confirm')
  await page.waitForFunction(() => !window.probe.screen.sheet &&
    !window.probe.screen.items.some(row => row.id === 'fcm-test'))
  assert.deepEqual(writes, [root + 'test', root + 'test', root + 'fcm', root + 'fcm'])
}
