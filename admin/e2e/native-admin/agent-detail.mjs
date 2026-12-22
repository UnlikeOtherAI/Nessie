import assert from 'node:assert/strict'
import { tsImport } from 'tsx/esm/api'
import { setupAgentCatalog } from './new-agent.mjs'

const { agent } = await tsImport('../agent-setup/fixture-data.ts', import.meta.url)

export async function checkAgentDetail({ page, base, fixtures, tap, form, visible, notice, command, send }) {
  const id = fixtures.agent.id
  const path = '/api/v1/agents/' + id
  const doc = fixtures.page
  const latest = { id: '72000000-0000-4000-8000-000000000009', versionNumber: 3, pageId: doc.id,
    body: fixtures.body, createdAt: doc.createdAt, authorType: 'user', authorId: doc.createdBy }
  const writes = []
  const reads = []
  const documentWrites = []
  const rejected = Promise.withResolvers()
  const updated = 'The team revised this document.'
  let allowed = true
  let record = { ...agent('level'), ...fixtures.agent }
  await setupAgentCatalog(page)
  await page.route('**/api/**', route => {
    const request = route.request()
    const url = new URL(request.url())
    const p = url.pathname
    const ok = data => route.fulfill({ json: { data, meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    if (p === path) {
      if (request.method() === 'PUT') {
        writes.push(request.postDataJSON())
        record = { ...record, ...request.postDataJSON() }
      }
      return ok({ ...record, teamId: fixtures.teamId, organizationId: fixtures.organizationId })
    }
    if (p === path + '/docs') return ok({ core: { state: 'active' }, space: { canRead: allowed, id: doc.spaceId },
      coreDocuments: [{ markdown: 'Illustrate the brief', role: 'identity' },
        { markdown: 'Always label the colours', role: 'working_rules' }] })
    if (p.startsWith('/api/v1/knowledge/')) reads.push(p)
    if (p === '/api/v1/knowledge/spaces/' + doc.spaceId) return ok({ ...doc, id: doc.spaceId, name: 'Studio',
      canWrite: true, ownerAgentId: id, canManageAccess: true, memberUserIds: [], memberAgentIds: [] })
    if (p === '/api/v1/knowledge/pages/' + doc.id) {
      if (request.method() === 'PATCH') {
        documentWrites.push([request.headers()['if-match'], request.postDataJSON().body])
        return rejected.promise.then(() => route.fulfill({
          status: 409, json: { error: { code: 'KNOWLEDGE_PAGE_REVISION_CONFLICT' } },
        }))
      }
      return ok(documentWrites.length ? { ...doc, revision: 2, latestVersion: { ...latest, body: updated } }
        : { ...doc, latestVersion: latest })
    }
    if (p === '/api/v1/knowledge/pages/' + doc.id + '/versions') return ok([latest])
    if (p === '/api/v1/agents/recruits/agents/' + id + '/setup') return ok({ items: [], recruitKey: null })
    if (p === path + '/run-failures') return ok({ failures: [] })
    if (p === path + '/skills') return ok({ canEdit: true, effective: [], mode: 'all_published', revision: 1,
      selections: [], supported: true, unavailableSelections: [] })
    if (p === path + '/communications') return ok({ items: [] })
    if (p === path + '/memory') return ok({ enabled: false, canChange: true, refusal: null,
      connection: { configured: false, identityReady: false, service: 'remember.ninja' } })
    if (p === path + '/memories') return ok({ records: [], scope: url.searchParams.get('scope'), nextOffset: null,
      retrieval: 'list', card: null })
    if (p === path + '/activity') return ok({ currentRun: null, recentToolCalls: [] })
    if (p === path + '/specialists' || p === path + '/specialist-team') return ok({ agentId: id, rootAgentId: id,
      rootRunId: null, assignments: [], canEdit: true, edges: [], jobs: [], nodes: [], truncated: false })
    if (p === path + '/store') return ok({ publishable: false, listing: null, origin: null })
    if (p === '/api/v1/identity/accounts/access-check-capability') return ok({ allowed: false })
    if (p === '/api/v1/comms/agents/' + id + '/mailbox') return ok(null)
    if (p === '/api/v1/comms/agents/' + id + '/clients-channels') return ok({ channels: [] })
    if (p.startsWith('/api/v1/workflows/agents/' + id + '/')) return ok([])
    if (['/status', '/mailbox'].includes(p.slice(path.length)) && p.startsWith(path)) return ok(null)
    if (['/children', '/conversations', '/todo-items', '/skills/catalogue', '/skills/categories']
      .some(suffix => p === path + suffix)) return ok([])
    return route.fallback()
  })
  const address = base + '/admin/agents/' + id
  const read = () => page.evaluate(() => window.probe.screen)
  const checkTab = async (tab, row) => {
    await tap('tabs', tab)
    await visible(row)
    const { items } = await read()
    assert.equal(new Set(items.map(item => item.id)).size, items.length, 'unique items on ' + tab)
  }
  await page.goto(address)
  await visible('instructions')
  assert.equal((await read()).items.find(item => item.id === 'instructions').value, 'Illustrate the brief')
  await tap('more-behaviour')
  await visible('manner-0')
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'PUT'),
    form('role', { role: 'Illustration and layout' }),
  ])
  assert.deepEqual(writes, [{ role: 'Illustration and layout' }])
  await checkTab('skills', 'skill-intro')
  await checkTab('todos', 'todos')
  await checkTab('sub-agents', 'specialists')
  await checkTab('schedule', 'description')
  await checkTab('advanced', 'open-documents')
  await tap('delete')
  await notice('download')
  const stale = await command('confirm')
  await tap('cancel')
  await tap('open-documents')
  await visible(doc.id)
  await send(stale)
  await tap(doc.id)
  await visible('contents')
  assert.equal((await read()).items.find(item => item.id === 'contents').value, fixtures.body)
  await tap('history')
  await notice('restore')
  assert.ok(!(await read()).sheet.items.find(item => item.id === 'restore').run)
  await tap('exit-panel')
  await tap('edit')
  await notice(doc.id + '-body')
  assert.equal((await read()).sheet.items.find(item => item.id === doc.id + '-body').value, fixtures.body)
  const bodyId = doc.id + '-body'
  await Promise.all([
    page.waitForRequest(request => request.method() === 'PATCH' && request.url().endsWith('/knowledge/pages/' + doc.id)),
    form(bodyId, { [bodyId]: 'My first change' }),
  ])
  await form(bodyId, { [bodyId]: 'My second change' })
  await page.waitForFunction(id => window.probe.screen.sheet.items.some(item =>
    item.id === id && item.value === 'My second change'), bodyId)
  rejected.resolve()
  await notice(doc.id + '-1-body')
  assert.equal((await read()).sheet.items.find(item => item.id === doc.id + '-1-body').value, updated)
  await tap('exit-panel')
  await tap('parent')
  assert.deepEqual(documentWrites, [['1', 'My first change']])
  await tap('create-document')
  await notice('new-doc-title')
  await tap('exit-panel')
  for (const [view, row] of [['memories', 'memory-scope'], ['access', 'tools'], ['activity', 'log']]) {
    await tap('advanced')
    await tap('open-' + view)
    await visible(row)
    const { items } = await read()
    assert.equal(new Set(items.map(item => item.id)).size, items.length, 'unique items on ' + view)
    if (view === 'memories') {
      await tap('memory-scope', 'shared')
      await page.waitForFunction(() => window.probe.screen.items.some(row =>
        row.id === 'memory-scope' && row.selected === 'shared'))
    }
  }
  await tap('log')
  await visible('none-tools')
  assert.equal(fixtures.stats.deletes, 0)
  assert.ok(reads.length)
  allowed = false
  reads.length = 0
  await page.goto(address + '?tab=documents')
  await visible('no-docs')
  assert.ok(!JSON.stringify(await read()).includes(fixtures.body))
  await checkTab('about', 'no-core')
  assert.ok(!JSON.stringify(await read()).includes('Illustrate the brief'))
  assert.deepEqual(reads.filter(url => url.includes(doc.spaceId) || url.includes(doc.id)), [])
}
