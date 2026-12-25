import assert from 'node:assert/strict'
import { opensInSettings } from './settings.mjs'

export async function checkSecurity({ base, page, tap, command, form, visible, notice, send, fixtures }) {
  const path = '/admin/security'
  const stamp = '2026-12-01T11:00:00.000Z'
  const id = n => '63000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const ref = n => 'sec_' + String(n).padStart(32, '0')
  const keys = [1, 2, 3].map(n => ({ name: 'Fixture ' + n, viewerMayManage: n === 1, locked: false,
    scopeType: 'personal', scopeId: '66666666-6666-4666-8666-666666666666', reference: ref(n),
    createdAt: stamp, updatedAt: stamp, status: n === 3 ? 'revoked' : 'active' }))
  const sessions = [1, 2].map(n => ({ sessionId: id(n), current: n === 1, lastUsedAt: stamp,
    clientType: 'native-ios', userAgent: null }))
  const changes = []
  const decisions = []
  let revealRequests = 0
  const answer = (route, data, meta) => route.fulfill({ json: { data, meta } })
  await page.route('**/api/auth/sessions**', route => {
    if (route.request().method() === 'DELETE') {
      changes.push(new URL(route.request().url()).pathname)
      sessions.pop()
      return answer(route, { revoked: 1 })
    }
    return answer(route, sessions)
  })
  await page.route('**/api/v1/workflows/secrets**', route => {
    const { pathname } = new URL(route.request().url())
    if (pathname.endsWith('/secrets')) return answer(route, keys)
    if (pathname.endsWith('/revoke')) {
      keys[0].status = 'revoked'
      changes.push(pathname)
      return answer(route, keys[0])
    }
    revealRequests++
    return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Access denied.' } } })
  })
  await page.route('**/api/v1/integrations/mcp/agent-access/**', route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname.endsWith('/in-progress')) return answer(route, { requestId: null })
    if (pathname.endsWith('/inheritance')) return answer(route, { enabled: false })
    if (pathname.endsWith('/pending') || pathname.endsWith('/authorization')) {
      return answer(route, { clientName: 'Sample app', redirectHost: 'fixture.invalid',
        credentialExpiresAt: stamp, requestedScopes: ['mail_read', 'agents_read', 'approvals_write'] })
    }
    if (pathname.endsWith('/mailboxes')) return answer(route, [{ accountId: id(8), label: 'Studio',
      address: 'example@example.invalid', scope: 'shared', source: 'gmail', selectionToken: 'fixture-selection' }])
    if (pathname.endsWith('/decide')) {
      decisions.push(request.postDataJSON())
      return answer(route, {})
    }
    return answer(route, { credentials: [] })
  })
  let exported
  const event = { id: id(5), resourceId: id(8), actorType: 'service', actorId: 'service',
    action: 'fixture.changed', createdAt: stamp, outcome: 'denied', resourceType: 'agent' }
  await page.route('**/api/v1/workflows/audit-log**', route => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (pathname.endsWith('/summary')) return answer(route, { entries: [], groupBy: searchParams.get('groupBy') })
    if (pathname.endsWith('/verify')) return answer(route, { valid: true, checkedCount: 1, unchainedCount: 0 })
    if (pathname.endsWith('/export')) {
      exported = searchParams.get('outcome')
      return route.fulfill({ contentType: 'text/csv', body: 'action\nfixture.changed\n' })
    }
    return answer(route, [event], { limit: 25, total: 1, hasMore: false, nextCursor: null, prevCursor: null })
  })
  await page.goto(base + path)
  await tap('key-' + ref(2))
  await notice('reference')
  assert.deepEqual(await page.evaluate(() => window.probe.screen.sheet.items.map(item => item.id)), ['name', 'reference', 'close'])
  await tap('close')
  await tap('key-' + ref(1))
  await notice(ref(1))
  await tap('edit')
  await notice('value')
  assert.equal(await page.evaluate(() => window.probe.screen.sheet.items.find(row => row.id === 'value').kind), 'secret')
  await tap('cancel')
  await tap('revoke')
  const stale = await command('confirm')
  await tap('cancel')
  await notice('reference')
  await send(stale)
  assert.deepEqual(changes, [])
  await tap('revoke')
  await tap('confirm')
  await visible('feedback')
  await tap('revoked')
  await visible('key-' + ref(3))
  assert.equal(revealRequests, 0)
  await tap('tabs', 'devices')
  await visible('session-' + id(1))
  assert.equal(await page.evaluate(id => !!window.probe.screen.items.find(item => item.id === id).choices,
    'session-' + id(1)), false)
  await tap('session-' + id(2), 'sign-out')
  await tap('sign-out')
  await page.waitForFunction(id => !window.probe.screen.items.some(item => item.id === id), 'session-' + id(2))
  assert.deepEqual(changes, ['/api/v1/workflows/secrets/' + ref(1) + '/revoke', '/api/auth/sessions/' + id(2)])
  await tap('tabs', 'audit')
  await visible('event-' + event.id)
  await tap('outcome', 'denied')
  await page.waitForFunction(() => location.search.includes('outcome=denied'))
  await tap('enable-from')
  await visible('from')
  await tap('verify')
  await visible('result')
  await tap('export')
  await page.waitForFunction(() => window.probe.filename?.endsWith('.csv') && window.probe.chunks.length)
  assert.equal(exported, 'denied')
  await tap('tabs', 'programs')
  await tap('pair')
  await form('review', { code: 'AB12CD34' })
  await notice('mail-0')
  await tap('mail-0')
  await tap('deny')
  await notice('decision')
  assert.equal(decisions.length, 1)
  assert.equal(decisions[0].approve, false)
  assert.deepEqual(decisions[0].mailboxSelections, [])
  assert.deepEqual(decisions[0].scopes, [])
  assert.equal(await page.evaluate(() => window.fixtureLeaked), false)
  fixtures.access.otherTeam = true
  await page.goto(base + path + '?tab=programs&authorize=fixture-authorization')
  await notice('approve')
  await notice('excluded-teams')
  await tap('all-teams')
  await notice('all-warning')
  assert.ok(await page.evaluate(() => !window.probe.screen.sheet.items.some(row => row.id === 'excluded-teams')))
  await tap('close')
  fixtures.access.otherTeam = false
  assert.equal(await page.evaluate(() => window.fixtureLeaked), false)
  fixtures.supervision.admin = false
  fixtures.access.operator = false
  await page.goto(base + path)
  await visible('new-key')
  const tabs = await page.evaluate(() => window.probe.screen.items.find(row => row.id === 'tabs').choices.map(row => row.id))
  assert.ok(!tabs.includes('sso'))
  // Your settings shows a person's own access only, whoever they are.
  fixtures.supervision.admin = true
  fixtures.access.operator = true
  await opensInSettings({ page, base }, 'security?tab=programs')
  const own = await page.evaluate(() => window.probe.screen.items)
  assert.deepEqual(own.find(row => row.id === 'tabs').choices.map(row => row.id), ['keys', 'programs', 'devices'])
  assert.ok(!own.some(row => row.id === 'org'))
}
