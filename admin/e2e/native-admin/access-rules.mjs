import assert from 'node:assert/strict'

export async function checkAccessRules({ base, page, tap, visible, notice, fixtures }) {
  const path = '/admin/advanced/access-rules'
  const endpoint = '/api/v1/workflows/policy/rules'
  const stamp = '2026-11-08T00:00:00Z'
  const id = n => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const rule = (n, defaultRule) => ({ id: id(n), defaultRule, priority: 100, organizationId: id(8),
    resourceType: 'agent', action: 'view', effect: 'allow', conditions: null, scope: 'organization', scopeId: id(8),
    createdBy: id(9), createdAt: stamp, updatedAt: stamp, bindings: [{ id: id(4), actorType: 'role', actorId: 'member' }] })
  let rows = [rule(1, 'protected'), rule(2, 'restored')]
  const writes = []
  let reads = 0
  await page.route('**' + endpoint + '**', route => {
    const request = route.request()
    if (request.method() === 'GET') {
      reads++
      return route.fulfill({ json: { data: rows, meta: { limit: 25, hasMore: false, total: rows.length,
        prevCursor: null, nextCursor: null } } })
    }
    if (request.method() === 'DELETE') {
      writes.push(new URL(request.url()).pathname)
      rows = rows.filter(row => row.id !== id(2))
    } else writes.push(request.postDataJSON())
    return route.fulfill({ json: { data: {} } })
  })
  fixtures.access.operator = false
  await page.goto(base + path)
  await visible('denied')
  assert.equal(reads, 0)
  fixtures.access.operator = true
  await page.goto(base + path)
  await visible(id(1))
  assert.equal(await page.evaluate(id => !!window.probe.screen.items.find(i => i.id === id).choices, id(1)), false)
  await tap(id(2), 'delete')
  await notice('consequence')
  assert.match(await page.evaluate(() => window.probe.screen.sheet.items.find(i => i.id === 'consequence').label),
    /comes back/)
  await tap('cancel')
  assert.deepEqual(writes, [])
  await tap('new')
  await tap('resource', 'finance_invoice')
  await tap('action', 'assign')
  await tap('resource', 'finance_cash_recovery')
  await page.waitForFunction(() => window.probe.screen.sheet?.items.find(i => i.id === 'resource')?.selected === 'finance_cash_recovery')
  const action = await page.evaluate(() => window.probe.screen.sheet.items.find(i => i.id === 'action'))
  assert.equal(action.selected, 'view')
  assert.deepEqual(action.choices.map(i => i.id), ['view'])
  await tap('role', 'member')
  await tap('effect', 'deny')
  await tap('save')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.deepEqual(writes, [{ resourceType: 'finance_cash_recovery', action: 'view', effect: 'deny',
    bindings: [{ actorType: 'role', actorId: 'member' }], scope: 'team', scopeId: fixtures.teamId, priority: 100 }])
  await tap(id(2), 'delete')
  await tap('confirm')
  await page.waitForFunction(id => !window.probe.screen.items.some(row => row.id === id), id(2))
  assert.equal(writes[1], endpoint + '/' + id(2))
}
