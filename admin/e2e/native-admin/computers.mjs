import assert from 'node:assert/strict'
import { opensInSettings } from './settings.mjs'

export async function checkComputers({ page, tap, visible, form, notice, base, fixtures }) {
  const organizationId = '22222222-2222-4222-8222-222222222222'
  const executorId = '33333333-3333-4333-8333-333333333333'
  const pairingId = '44444444-4444-4444-8444-444444444444'
  const ownerUserId = '66666666-6666-4666-8666-666666666666'
  const fingerprint = 'sha256:' + 'a'.repeat(64)
  const stamp = '2026-10-06T10:00:00.000Z'
  const record = { authorizationRevision: 1, createdAt: stamp, id: executorId, label: 'Studio PC', profiles: ['workspace_sandbox'],
    scope: { kind: 'private', organizationId }, status: 'online', updatedAt: stamp }
  let detailed = false
  const previews = []
  const claims = []
  const unexpected = []
  const catalogs = []
  const reply = (route, data) => route.fulfill({ json: { data } })
  await page.route('**/api/v1/executors**', route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const path = pathname.slice('/api/v1/executors'.length)
    if (request.method() === 'GET') {
      if (!path) return reply(route, detailed ? [
        { ...record, pairedByViewer: true, viewerAccess: { kind: 'owner' }, sharedWithTeam: false },
      ] : [])
      if (path === '/dev/features') return reply(route, { otherSessions: false })
      if (path === '/executor-sessions/catalog') {
        catalogs.push([searchParams.get('source'), searchParams.get('executorId')])
        return reply(route, { sections: [] })
      }
      if (path === '/dev/machines/t3-sessions') {
        const list = (computer, thread) => ({ executorId: computer, label: 'PC', available: false, enabled: true,
          snapshot: { environmentId: pairingId, more: false,
            rows: [{ id: thread, title: thread, running: false, updatedAt: stamp }] } })
        return reply(route, [list(executorId, 'proof'), list(pairingId, 'other-machine')])
      }
      if (path === '/' + executorId + '/coding-sessions') return reply(route, { canClose: true, sessions: [] })
      if (path === '/' + executorId + '/leases') return reply(route, [])
      if (path === '/' + executorId + '/agents') return reply(route, [])
      if (path === '/executor-workspace-reviews/mine' || path === '/executor-sessions') return reply(route, [])
      if (path === '/folder-sync') return reply(route, { computers: [] })
      if (path === '/' + executorId) return reply(route, record)
      if (path === '/' + executorId + '/folder-sync') return reply(route, {
        executorId, status: 'paused', rootLabel: 'Studio', includeSensitive: false, confirmedAt: stamp,
        lastReportAt: null, report: null, health: null, canManage: false, canDisable: true,
        conflicts: null, heldDeletes: null,
      })
      if (path === '/' + executorId + '/sharing') return reply(route, {
        executorId, teamId: searchParams.get('teamId'), ownerUserId, everyone: false, people: [], projects: [],
        availablePeople: [], availableProjects: [],
      })
      if (path === '/' + executorId + '/access') return reply(route, {
        canManage: true, executorId, effectiveAccess: { organizationRole: 'member', privateAssignment: 'admin', projectRole: null },
        descriptorRevisions: [{ commandAllowlist: ['git *'], localPolicyDigest: fingerprint,
          operationKeys: ['file.read', 'command.run'], profiles: ['workspace_sandbox'],
          reviewStatus: 'active', revision: 1, workspaceFolders: ['studio'] }],
      })
    }
    unexpected.push(path)
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found.' } } })
  })
  await page.route('**/api/executor-pairing/**', route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname.endsWith('/options')) return reply(route, {
      organization: { id: organizationId, name: 'Fixture' }, scopes: ['private'],
      teams: [{ id: fixtures.teamId, name: 'Proof team', projectIds: [] }],
    })
    if (pathname.endsWith('/preview')) {
      previews.push(request.postDataJSON().code)
      return reply(route, { expiresAt: new Date(Date.now() + 600_000).toISOString(), fingerprint, machineName: 'Studio PC',
        pairingId, platformFacts: { platform: { architecture: 'x64', os: 'windows', osMajorVersion: 19045 },
          sandboxBackend: 'hyperv', supervisor: 'service' } })
    }
    if (pathname.endsWith('/claim')) {
      claims.push(request.postDataJSON())
      return reply(route, { executorId, pairingId, status: 'confirmed' })
    }
    if (pathname.endsWith('/outcome')) return reply(route, { status: 'waiting' })
    unexpected.push(pathname)
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found.' } } })
  })
  await page.route('**/api/v1/identity/accounts/**/agents', route => reply(route, {
    agents: [], canManage: true, manageReason: null, rule: 'listed', subjectId: 'computer:' + executorId, toolsLabel: null,
  }))
  await page.route('**/api/v1/workflows/executors/*/standing-policies', route => reply(route, { policies: [] }))
  await page.goto(base + '/admin/personal/computers')
  await visible('install')
  await tap('help')
  await notice('online')
  await tap('close')
  await tap('add')
  await tap('download')
  await notice('setup')
  await tap('installed')
  await tap('enter')
  await form('lookup', { entry: 'abc' })
  await notice('refusal')
  assert.deepEqual(previews, [])
  await form('lookup', { entry: '0123 4567' })
  await notice('machine')
  assert.equal(await page.evaluate(() => window.probe.screen.sheet.items.find(item => item.id === 'machine').label), 'Studio PC')
  await tap('other-code')
  await notice('entry')
  await tap('close')
  assert.deepEqual(claims, [])
  await page.goto(base + '/admin/computers?create=1&code=12345678')
  await notice('machine')
  await page.waitForFunction(() => !location.search && window.probe.path === '/admin/computers')
  assert.equal(await page.evaluate(() => window.probe.addresses.some(value => value.includes('12345678'))), false)
  assert.deepEqual(previews, ['01234567', '12345678'])
  assert.deepEqual(claims, [])
  assert.equal(await page.evaluate(() => JSON.stringify(window.probe.screen).includes('12345678')), false)
  await tap('connect')
  await page.waitForFunction(() => window.probe.screen.sheet?.items.some(i => ['waiting', 'share', 'refusal'].includes(i.id)))
  assert.equal(await page.evaluate(() => window.probe.screen.sheet.items.find(i => i.id === 'refusal')?.label), undefined)
  await notice('folders')
  assert.equal(claims.length, 1)
  assert.equal(claims[0].teamId, fixtures.teamId)
  assert.equal(claims[0].fingerprint, fingerprint)
  assert.equal(claims[0].scope.kind, 'private')
  await tap('share')
  await notice('skip')
  await tap('everyone')
  await page.waitForFunction(() => !window.probe.screen.sheet.items.some(item => item.id === 'skip'))
  await tap('close')
  detailed = true
  await page.goto(base + '/admin/computers/' + executorId)
  await visible('now')
  await visible('rename')
  assert.equal(await page.evaluate(() => window.probe.screen.title), 'Studio PC')
  await tap('tab', 'agents')
  await visible('none')
  await tap('tab', 'people')
  await visible('everyone')
  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/executors/executor-sessions/catalog'),
    tap('tab', 'sessions'),
  ])
  await visible('recent-state')
  await visible('recent-proof')
  await visible('import')
  const items = await page.evaluate(() => window.probe.screen.items.map(row => row.id))
  assert.ok(!items.includes('source') && !items.includes('recent-other-machine'))
  assert.deepEqual(catalogs.at(-1), ['t3', executorId])
  await tap('tab', 'activity')
  await page.waitForFunction(() => window.probe.screen.items?.some(i => i.id === 'tab' && i.selected === 'activity'))
  await tap('tab', 'sync')
  await visible('owner-only')
  assert.equal(await page.evaluate(() => window.probe.screen.items.some(i => i.id === 'resume')), false)
  await tap('tab', 'overview')
  await visible('now')
  assert.equal(claims.length, 1)
  await opensInSettings({ page, base }, 'computers')
  assert.deepEqual(unexpected, [])
}
