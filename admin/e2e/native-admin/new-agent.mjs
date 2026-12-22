import assert from 'node:assert/strict'
import { tsImport } from 'tsx/esm/api'

const { agent, modelOptions, tierOffers, tools } = await tsImport('../agent-setup/fixture-data.ts', import.meta.url)

export async function setupAgentCatalog(page) {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    const ok = data => route.fulfill({ json: { data } })
    if (path === '/api/v1/inference/tiers') return ok(tierOffers('admins=high'))
    if (path === '/api/v1/agents/models') return ok(modelOptions())
    if (path === '/api/v1/integrations/tools') return ok(tools)
    if (path === '/api/v1/integrations/mcp/tools') return ok([])
    return route.fallback()
  })
}

export async function checkNewAgent({ page, base, fixtures, tap, form, visible, notice, command, send }) {
  const created = []
  const conversations = []
  await setupAgentCatalog(page)
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() !== 'POST') return route.fallback()
    if (path === '/api/v1/agents/designer/chat') {
      const call = { id: '1', name: 'set_name' }
      const frame = (event, data) => 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'
      return route.fulfill({ contentType: 'text/event-stream', body: frame('tool_call.start', call)
        + frame('tool_call.done', { ...call, args: { name: 'Line artist' } })
        + frame('text.delta', { content: 'I named the agent Line artist.' }) })
    }
    if (path === '/api/v1/agents') {
      const body = request.postDataJSON()
      created.push(body)
      return route.fulfill({ json: { data: { ...agent('level'), ...body, teamId: fixtures.teamId,
        organizationId: fixtures.organizationId } } })
    }
    if (path === '/api/v1/messaging/channels/conversations') {
      conversations.push(request.postDataJSON().agentIds)
      return route.fulfill({ status: 400, json: { error: { code: 'BAD_REQUEST', message: 'Invalid request.' } } })
    }
    return route.fallback()
  })
  await page.goto(base + '/admin/agents/new?mode=create')
  await visible('empty')
  const row = id => page.evaluate(id => {
    const root = window.probe.screen
    return (root.sheet ?? root).items.find(item => item.id === id)
  }, id)
  const value = (id, key, expected) => page.waitForFunction(([id, key, expected]) => {
    const root = window.probe.screen
    return (root.sheet ?? root).items?.some(item => item.id === id && item[key] === expected)
  }, [id, key, expected])
  assert.ok(!(await row('create-agent')).run)
  await form('message-0', { 'message-0': 'Draw line illustrations' })
  await tap('send')
  await value('draft', 'label', 'Line artist')
  await visible('message-1')
  await tap('edit')
  await value('name', 'value', 'Line artist')
  await visible('level-high')
  assert.ok(!(await row('level-high')).run)
  await tap('avatar')
  await notice('photo-picker')
  assert.equal((await row('photo-picker')).fileId, 'new')
  await tap('exit-panel')
  await tap('tools')
  await notice('tool-filter')
  await form('tool-filter', { 'tool-filter': 'web_search' })
  await notice('tool-web_search')
  assert.ok(!(await row('tool-web_fetch')))
  await tap('tool-web_search')
  await value('tool-web_search', 'checked', false)
  await tap('exit-panel')
  await tap('web')
  await value('web', 'checked', true)
  await tap('web')
  await value('web', 'checked', false)
  await form('role', { role: 'Illustration' })
  await value('role', 'value', 'Illustration')
  await tap('mode', 'create')
  await visible('turn-0')
  assert.match((await row('draft')).detail, /Illustration/)
  assert.equal(created.length, 0)
  const action = await command('create-agent')
  await send(action)
  await send(action)
  await visible('retry-conversation')
  assert.equal(created.length, 1)
  assert.equal(created[0].name, 'Line artist')
  assert.equal(created[0].role, 'Illustration')
  assert.equal(created[0].toolPolicy.web_search, false)
  assert.equal(created[0].toolPolicy.web_fetch, false)
  assert.ok(!created[0].toolPolicy.deep_water_run_update)
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/messaging/channels/conversations')),
    tap('retry-conversation'),
  ])
  await visible('retry-conversation')
  assert.equal(created.length, 1)
  assert.deepEqual(conversations, [[agent('level').id], [agent('level').id]])
}
