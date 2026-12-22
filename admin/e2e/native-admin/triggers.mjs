import assert from 'node:assert/strict'

export async function checkTriggers({ page, fixtures, tap, form, command, send, visible, notice, base }) {
  const id = 'aa556600-0000-4222-8111-111111111111'
  const deliveryId = 'aa556600-0000-4222-8111-222222222222'
  const at = '2026-12-20T12:00:00Z'
  const path = base + '/admin/automations/triggers/' + id
  const url = '/api/v1/workflows/triggers/' + id
  const trigger = { id, agentId: fixtures.agent.id, name: 'Illustration request', enabled: true, status: 'active',
    type: 'webhook', visibility: 'team', config: {}, createdAt: at, updatedAt: at }
  const history = [{ id: deliveryId, triggerId: id, status: 'delivered', source: 'untrusted', payload: {}, createdAt: at }]
  let reads = 0
  const writes = []
  const closed = () => page.waitForFunction(() => !window.probe.screen.sheet)
  const reply = (route, data) => route.fulfill({ json: { data, ...(Array.isArray(data) ? {
    meta: { total: data.length, nextCursor: null, prevCursor: null, hasMore: false },
  } : {}) } })
  await page.route('**/api/v1/workflows?*', route => reply(route, []))
  await page.route('**/api/v1/workflows/workflow-installations?*', route => reply(route, []))
  await page.route('**/api/v1/workflows/triggers**', route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (request.method() !== 'GET') {
      writes.push([request.method(), pathname])
      if (pathname === url + '/pause') trigger.status = 'paused'
      if (pathname === url + '/resume') trigger.status = 'active'
      if (pathname === url && request.method() === 'PUT') trigger.name = request.postDataJSON().name
    }
    if (pathname === url + '/history') return reply(route, history)
    if (pathname.endsWith('/evidence')) {
      reads++
      return reply(route, { body: '<script>example</script>' })
    }
    if (pathname === url || pathname.startsWith(url + '/')) return reply(route, trigger)
    if (pathname.endsWith('/triggers')) return reply(route, [trigger])
    return reply(route, [])
  })
  await page.goto(path, { waitUntil: 'domcontentloaded' })
  await visible('delivery-' + deliveryId + '-original')
  assert.equal(reads, 0)
  const stale = await command('delete-trigger')
  await tap('delivery-' + deliveryId + '-original')
  await notice('body')
  assert.equal(reads, 1)
  await send(stale)
  assert.equal(await page.evaluate(() => window.probe.screen.sheet.items[0].label), '<script>example</script>')
  await tap('close')
  await closed()
  await tap('secret')
  await notice(id)
  const issue = await page.evaluate(() => window.probe.screen.sheet.items[0])
  assert.equal(issue.kind, 'webhookSecret')
  assert.equal('value' in issue, false)
  await tap('close')
  await closed()
  await tap('delete-trigger')
  await notice('confirm')
  await tap('cancel')
  await closed()
  assert.deepEqual(writes, [])
  await tap('pause-trigger')
  await visible('resume-trigger')
  await tap('resume-trigger')
  await visible('pause-trigger')
  assert.deepEqual(writes, [['POST', url + '/pause'], ['POST', url + '/resume']])
  await tap('edit-trigger')
  await notice('name')
  await form('name', { name: 'Revised illustration request' })
  await page.waitForFunction(() => window.probe.screen.sheet?.items.some(row => row.id === 'name'
    && row.value === 'Revised illustration request'))
  await tap('close')
  await closed()
  await page.waitForFunction(() => window.probe.screen.title === 'Revised illustration request')
  assert.equal(trigger.name, 'Revised illustration request')
  trigger.retiredAt = at
  await page.reload({ waitUntil: 'domcontentloaded' })
  await visible('deliveries')
  assert.equal(await page.evaluate(() => window.probe.screen.items.some(row =>
    ['edit-trigger', 'delete-trigger', 'pause-trigger', 'secret'].includes(row.id))), false)
}
