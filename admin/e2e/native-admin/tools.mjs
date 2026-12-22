import assert from 'node:assert/strict'

export async function checkTools({ page, tap, visible, command, send, notice, base, fixtures }) {
  const path = base + '/admin/advanced/tools'
  const id = n => '44444444-4444-4444-8444-' + String(n).padStart(12, '0')
  const common = { scopeKey: 'team', transport: 'mcp', inputSchema: { type: 'object' },
    outputSchema: null, transportConfig: {}, enabled: true, version: '1', tags: ['proof'],
    description: 'Check the proof.', mcpInstanceId: id(20), managedProductSlug: null, builtin: false,
    status: 'pending_review', policyKey: 'read', toolId: 'read', source: 'mcp-remote', requiresExplicitGrant: true }
  const tool = { ...common, id: id(1), label: 'Alpha proof' }
  const fixed = { ...common, id: id(2), label: 'Built in', source: 'builtin', builtin: true, mcpInstanceId: null,
    policyKey: 'update', toolId: 'deep_water_run_update', status: 'active', heldByPersonalAssistant: true }
  const managed = { ...common, id: id(3), label: 'Research tool', managedProductSlug: 'deep-water', policyKey: 'research' }
  const targets = [
    { id: id(5), name: 'Assistant', role: 'Personal', agentKind: 'personal_assistant', toolPolicy: {} },
    { id: id(6), name: 'Research', role: 'Research', agentKind: 'standard', toolPolicy: { research: true, update: true } },
  ]
  const reads = []
  const writes = []
  const reply = (route, data) => route.fulfill({ json: { data } })
  await page.route('**/api/v1/integrations/mcp/tools**', route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    if (request.method() === 'GET') {
      reads.push(pathname)
      if (pathname.endsWith('/policy-targets')) return reply(route, targets)
      return reply(route, [tool, fixed, managed].filter(row => ['source', 'status']
        .every(key => !searchParams.has(key) || searchParams.get(key) === row[key])))
    }
    const input = request.postDataJSON()
    writes.push({ pathname, input })
    if (pathname.endsWith('/status')) {
      tool.status = input.status
      return reply(route, { updated: 1 })
    }
    targets[1].toolPolicy.read = input.enabled
    return reply(route, targets[1])
  })
  fixtures.supervision.admin = false
  await page.goto(path)
  await visible('denied')
  await page.goto(path + '/' + id(1))
  await visible('denied')
  assert.equal(reads.length, 0)
  fixtures.supervision.admin = true
  await page.goto(path + '?source=mcp-remote&status=pending_review&instance=' + id(20))
  await visible('tool-0')
  await visible('tool-1')
  assert.ok(await page.evaluate(() => !window.probe.screen.items.some(row => row.id === 'select-1')))
  const search = await command('search')
  await send({ ...search, value: search.value + ':' + JSON.stringify({ search: 'Alpha' }) })
  await page.waitForFunction(() => !window.probe.screen.items.some(row => row.id === 'tool-1')
    && new URLSearchParams(location.search).get('search') === 'Alpha')
  await tap('all')
  await tap('review')
  await notice('approve')
  await tap('cancel')
  assert.deepEqual(writes, [])
  await tap('review')
  await tap('approve')
  await visible('empty')
  assert.deepEqual(writes[0].input, { status: 'active', toolRegistryEntryIds: [tool.id] })
  await page.goto(path + '/' + tool.id)
  await tap('inputSchema')
  await notice('data')
  await tap('close')
  await tap('policy-1')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'policy-1' && row.checked && row.run))
  assert.deepEqual(writes[1], { pathname: '/api/v1/integrations/mcp/tools/' + tool.id + '/policy-targets/' + id(6),
    input: { enabled: true } })
  await page.goto(path + '/' + fixed.id)
  await visible('policy-1')
  assert.ok(await page.evaluate(() => {
    const rows = window.probe.screen.items
    return rows.filter(row => row.id.startsWith('policy-')).every(row => row.checked && !row.run)
      && !rows.some(row => row.id === 'review')
  }))
  await page.goto(path + '?source=danger')
  await visible('unavailable')
  assert.equal(writes.length, 2)

  // Simulate a refusal. No live request, archive ticket or signed-out redirect.
  fixtures.access.archive = true
  const preparations = []
  await page.route('**/api/v1/identity/teams/*/archive/access', route =>
    reply(route, { visible: true, canArchive: true }))
  await page.route('**/api/v1/identity/teams/*/archive/prepare', route => {
    preparations.push(route.request().postDataJSON())
    return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'Changed.' } } })
  })
  await page.goto(path + '?source=danger')
  await tap('archive')
  const first = await command('first')
  await send(first)
  await notice('final')
  await send(first)
  await tap('cancel')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.deepEqual(preparations, [])
  await tap('archive')
  await tap('first')
  await tap('final')
  await notice('failed')
  await tap('final')
  await command('cancel')
  assert.equal(preparations.length, 2)
  assert.ok(preparations[0].requestId)
  assert.deepEqual(preparations[1], preparations[0])
  await tap('cancel')
  fixtures.access.archive = false
}
