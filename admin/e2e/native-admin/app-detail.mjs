import assert from 'node:assert/strict'

const appId = 'ab111111-1111-4111-8111-111111111111'
const id = 'ab222222-2222-4222-8222-222222222222'
const otherId = 'ab333333-3333-4333-8333-333333333333'

export async function checkAppDetail({ page, tap, visible, form, notice, base, fixtures }) {
  const account = { canDisconnect: true, canReconnect: true, canRefreshCapabilities: false,
    id, displayName: 'Design team', scopeType: 'team', scopeId: appId, status: 'connected',
    lastConnectedAt: null, errorMessage: null }
  const other = { ...account, id: otherId, displayName: 'Shared archive', canDisconnect: false, canReconnect: false,
    status: 'expired' }
  const app = {
    aliases: [], appSource: 'nessie', categories: ['development'], displayName: 'Proof library',
    distribution: 'remote', featured: false, id: appId, locked: false, managedByIntegration: false, name: 'proof',
    primaryCategory: 'development', shortDescription: 'Review proofs.', slug: 'proof-library',
    state: 'available', tags: [], toolCount: 1, trustLevel: 'verified', vendor: null, availableForNewConnections: true,
    promptCount: null, resourceCount: null, authMethod: 'api_key', canCurate: false, canEditTransport: false,
    agentsWithAccess: [], connectionCount: 0, connections: [], capabilities: { tools: [{ name: 'read_proof' }] },
  }
  await page.route('**/api/v1/comms/providers', route => route.fulfill({ json: {
    data: { providers: [], slackPosting: false },
  } }))
  await page.route('**/api/v1/identity/accounts?scope=me', route => route.fulfill({ json: { data: { accounts: [] } } }))
  const writes = []
  const data = (route, value) => route.fulfill({ json: { data: value } })
  await page.route('**/api/v1/integrations/**', route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (request.method() === 'GET') {
      if (pathname.endsWith('/apps')) return data(route, { apps: [app], installedCount: app.connections.length,
        totalCount: 1, categories: [{ category: 'development', label: 'Development', count: 1 }], featured: [] })
      if (pathname.endsWith('/apps/proof-library')) return data(route, app)
      if (pathname.endsWith('/mandatory-actions')) return data(route, {
        manageOrganization: false, manageTeam: false, rules: [],
      })
      return route.fallback()
    }
    writes.push([request.method(), pathname.split('/').at(-1)])
    if (pathname.endsWith('/proof-library/connect')) {
      assert.deepEqual(request.postDataJSON(), { scopeType: 'team', accountLabel: 'Review desk' })
      return data(route, { connectionId: id, status: 'needs_secret' })
    }
    if (pathname.endsWith('/' + id + '/secret')) {
      const body = request.postDataJSON()
      assert.equal(body.shared, true)
      assert.equal(body.secret, 'synthetic-example')
      return data(route, { placement: 'shared' })
    }
    if (pathname.endsWith('/' + id + '/reconnect')) {
      assert.deepEqual(request.postDataJSON(), { verify: true })
      app.connections = [account, other]
      app.connectionCount = app.connections.length
      return data(route, { connectionId: id, status: 'connected' })
    }
    if (pathname.endsWith('/' + id + '/audience')) {
      assert.deepEqual(request.postDataJSON(), { accountLabel: 'Review copy', scopeType: 'user' })
      return data(route, {})
    }
    return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Access denied.' } } })
  })
  const address = base + '/admin/apps/proof-library'
  await page.goto(address)
  await visible('tool-read_proof')
  await tap('tabs', 'connect')
  await visible('user')
  await tap('user')
  await notice('audience')
  await tap('cancel')
  assert.deepEqual(writes, [])
  await page.goto(address + '?connect=true')
  await notice('audience')
  await tap('audience', 'team')
  await form('account', { account: 'Review desk' })
  await page.waitForFunction(() => window.probe.screen.sheet.items.find(item => item.id === 'account')?.value === 'Review desk')
  assert.deepEqual(writes, [])
  await tap('connect')
  await tap('add')
  await notice('private')
  const secret = await page.evaluate(() => window.probe.screen.sheet.items.find(row => row.id === 'private'))
  assert.equal(secret.kind, 'secret')
  assert.ok(!('value' in secret) && !('run' in secret))
  await tap('audience', 'shared')
  await form('save', { private: 'synthetic-example' })
  await notice('success')
  assert.ok(!await page.evaluate(() => JSON.stringify(window.probe.screen).includes('synthetic-example')))
  await tap('done')
  await tap('tabs', 'accounts')
  await visible(id + '-disconnect')
  const rows = await page.evaluate(() => window.probe.screen.items.map(row => row.id))
  for (const absent of ['remove-all', otherId + '-disconnect', otherId + '-reconnect', otherId + '-audience', 'edit']) {
    assert.ok(!rows.includes(absent))
  }
  await tap(id + '-disconnect')
  await notice('warning')
  await tap('cancel')
  await tap(id + '-audience')
  await tap('audience', 'user')
  await form('account', { account: 'Review copy' })
  await page.waitForFunction(() => window.probe.screen.sheet.items.find(item => item.id === 'account')?.value === 'Review copy')
  await tap('save')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.deepEqual(writes, [['POST', 'connect'], ['POST', 'secret'], ['POST', 'reconnect'], ['PUT', 'audience']])
  app.connections = [account]
  app.connectionCount = 1
  await page.goto(address + '?tab=accounts')
  await tap('remove-all')
  await notice('confirm')
  await tap('cancel')
  assert.equal(writes.length, 4)

  fixtures.supervision.admin = false
  app.setupSurface = { kind: 'project_sources', provider: 'jira', label: 'Board settings' }
  const project = { id, organizationId: fixtures.organizationId, teamId: fixtures.teamId,
    createdAt: '2026-12-17T09:00:00.000Z', avatarEmoji: null, avatarAttachmentId: null, name: 'Studio', memberCount: 1 }
  const boards = []
  await page.route('**/api/v1/tasks/projects', route => data(route, [
    project, { ...project, id: otherId, name: 'Other project' },
    { ...project, id: appId, name: 'Archived', archivedAt: project.createdAt },
  ]))
  await page.route('**/api/v1/tasks/projects/*/members', route => data(route,
    route.request().url().includes('/' + id + '/') ? [{ userId: '66666666-6666-4666-8666-666666666666' }] : []))
  await page.route('**/api/v1/tasks/projects/*/boards', route => {
    boards.push(new URL(route.request().url()).pathname)
    return data(route, [])
  })
  await page.goto(address)
  await tap('tabs', 'connect')
  await tap('board')
  await notice(id)
  await page.waitForFunction(() => !window.probe.screen.sheet.items.some(item => item.id === 'checking'))
  const projects = await page.evaluate(() => window.probe.screen.sheet.items.map(item => item.id))
  assert.deepEqual(projects, [id, 'exit-panel'])
  await tap(id)
  await notice('project')
  await page.waitForFunction(() => !window.probe.screen.sheet.items.some(item => item.kind === 'loading'))
  assert.ok(boards.length && boards.every(path => path === '/api/v1/tasks/projects/' + id + '/boards'))
  await tap('back')
  await tap('exit-panel')
}
