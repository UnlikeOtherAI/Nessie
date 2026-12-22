import assert from 'node:assert/strict'

export async function checkUsage({ page, tap, command, send, visible, base, fixtures }) {
  const address = base + '/admin/usage'
  const id = '55555555-5555-4555-8555-555555555555'
  const scope = { organisationId: id, teamId: id, userId: id, tokenVersion: 1 }
  const policy = { policy_id: id, scope_type: 'team', scope_id: id, mode: 'off', limit_credits: null,
    remaining_credits: null, period: 'monthly', version: 4, spent_credits: '12', held_credits: '2' }
  const quota = { scopeType: 'team', scopeId: id, name: 'Proof team', limitBytes: null, usedBytes: '4096' }
  const reply = (route, data) => route.fulfill({ json: { data } })
  const root = '**/api/v1/billing-platform/'
  const writes = []
  const reads = []
  let manager = false
  let deleted = false
  await page.route(root + 'billing/capability', route => reply(route, {
    scope, canManageBilling: manager, canReadStatement: false, canReadTeamUsage: false,
  }))
  await page.route(root + 'billing/credit-budgets**', route => {
    const request = route.request()
    if (request.method() !== 'GET') {
      const body = request.postDataJSON()
      writes.push(body)
      if (request.method() === 'DELETE') deleted = true
      else Object.assign(policy, { version: policy.version + 1, mode: body.mode })
    }
    return reply(route, { budgets: deleted ? [] : [policy] })
  })
  await page.route(root + 'storage/quotas', route => {
    reads.push('storage')
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON()
      writes.push(body)
      quota.limitBytes = body.limitBytes
    }
    return reply(route, { quotas: [quota] })
  })
  await page.route(root + 'ledger/usage?*', route => {
    const filters = new URL(route.request().url()).searchParams
    const by = filters.get('by')
    const period = filters.get('period')
    reads.push(by + '/' + period)
    const totals = { outputTokens: 0, estimatedCost: 0, unpricedTokens: 7,
      totalTokens: 7, inputTokens: 6, cacheReadTokens: 1 }
    return reply(route, { ...totals, by, period,
      rows: by === 'agent' ? [{ ...totals, kind: 'private_agents', count: 2, name: 'Private name', id }] : [] })
  })
  fixtures.access.operator = false
  fixtures.supervision.admin = false
  await page.goto(address)
  await visible('budget-0')
  assert.deepEqual(reads, [])
  assert.ok(await page.evaluate(() => window.probe.screen.items.every(row =>
    !row.choices && !['storage', 'usage', 'budget-0-mode'].includes(row.id))))
  manager = true
  fixtures.access.operator = true
  fixtures.supervision.admin = true
  await page.goto(address + '?by=agent&period=week')
  await visible('usage-0')
  assert.ok(reads.includes('agent/week'))
  assert.ok(await page.evaluate(() => {
    const row = window.probe.screen.items.find(item => item.id === 'usage-0')
    return !row.run && !JSON.stringify(row).includes('Private name')
  }))
  await tap('period', 'year')
  await page.waitForFunction(() => new URLSearchParams(location.search).get('period') === 'year')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'period' && row.selected === 'year')
    && window.probe.screen.items.some(row => row.id === 'usage-0'))
  await tap('by', 'team')
  await visible('usage-empty')
  assert.ok(reads.includes('agent/year') && reads.includes('team/year'), JSON.stringify(reads))
  await tap('storage-0')
  const save = async gb => {
    const action = await command('save')
    await send({ ...action, value: action.value + ':' + JSON.stringify({ gb }) })
  }
  await save('-2')
  await page.waitForFunction(() => window.probe.screen.sheet.items.some(row => row.id === 'gb' && row.error))
  assert.deepEqual(writes, [])
  await save('1.5')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  await command('storage-0')
  assert.deepEqual(writes[0], { scopeType: 'team', limitBytes: '1610612736' })
  await tap('budget-0-mode', 'unlimited')
  await command('budget-0', 'delete')
  assert.equal(writes[1].expected_version, 4)
  assert.equal(writes[1].mode, 'unlimited')
  await tap('budget-0', 'delete')
  await tap('cancel')
  assert.equal(writes.length, 2)
  await tap('budget-0', 'delete')
  await tap('confirm')
  await visible('empty')
  assert.deepEqual(writes[2], { expected_version: 5 })
}
