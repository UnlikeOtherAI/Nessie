import assert from 'node:assert/strict'
import { opensInSettings } from './settings.mjs'

export async function checkGoogle({ page, tap, visible, command, notice, base }) {
  const address = base + '/admin/personal/google'
  const id = '99999999-9999-4999-8999-999999999999'
  let transfers = [{ id, incoming: true, address: 'studio@example.test', expiresAt: '2027-01-01T00:00:00Z' }]
  const cancelled = []
  const grants = []
  const accounts = []
  const reply = (route, data) => route.fulfill({ json: { data } })
  await page.route('**/api/v1/identity/accounts?scope=me', route => reply(route, { accounts }))
  await page.route('**/api/v1/comms/google/transfers', route => reply(route, { transfers }))
  await page.route('**/api/v1/comms/google/transfers/*/cancel', route => {
    cancelled.push(new URL(route.request().url()).pathname)
    transfers = []
    return reply(route, {})
  })
  await page.route('**/api/v1/comms/providers', route => reply(route, {
    providers: [{ provider: 'google', available: true, approvedCapabilities: ['gmail.read', 'gmail.compose'] }],
  }))
  await page.route('**/api/v1/comms/connections/google/start', route => {
    grants.push(route.request().postDataJSON().capabilities)
    return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Access denied.' } } })
  })
  await page.goto(address + '?error=access_denied&provider=google')
  await visible('notice')
  await page.waitForFunction(() => location.search === '')
  await visible('cap-gmail.send')
  await command('accept-0')
  await tap('decline-0')
  await page.waitForFunction(() => !window.probe.screen.items.some(row => row.id === 'decline-0'))
  assert.deepEqual(cancelled, ['/api/v1/comms/google/transfers/' + id + '/cancel'])
  await visible('cap-gmail.send')
  assert.ok(await page.evaluate(() => window.probe.screen.items.some(row => row.id === 'cap-gmail.send'
    && !row.checked && !row.run)))
  await tap('cap-gmail.compose')
  await page.waitForFunction(() => window.probe.screen.items.some(row => row.id === 'cap-gmail.compose' && !row.checked))
  await tap('grant-selected')
  await visible('consent-error')
  assert.deepEqual(grants, [['gmail.read']])
  accounts.push({ id: 'comms:' + id, kind: 'comms', service: 'google', serviceName: 'Google', purpose: 'mail',
    label: 'alex@example.test', detail: null, scope: 'person', owner: { kind: 'person', isViewer: true, userId: id, displayName: 'Alex' },
    status: { word: 'connected', remedy: 'none', sentence: 'Connected' }, capabilities: [], actions: [], integration: null,
    agents: { rule: 'requester', count: null, canManage: false }, connectedAt: '2026-12-17T00:00:00Z', lastActiveAt: null })
  await page.goto(address + '?connected=google')
  await visible('notice')
  await command('account-0')
  await tap('connect')
  await notice('cap-gmail.read')
  await tap('cancel')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.equal(grants.length, 1)
  const usedIn = { agents: [], browsers: [], projects: [], automations: [], hiddenCount: 1 }
  const subject = encodeURIComponent(accounts[0].id)
  const path = '**/api/v1/identity/accounts/' + subject
  let allowed = false
  const calls = []
  const agent = { agentId: id, name: 'Jack', visibility: 'team', role: null, tools: 'off', allowed }
  await page.route('**/api/v1/comms/mailbox-shares', route =>
    reply(route, { teamName: 'Proof', canApprove: false, requests: [] }))
  await page.route('**/api/v1/comms/connections', route => reply(route, { connections: [] }))
  let detail = accounts[0]
  await page.route(path, route => reply(route, { account: detail, usedIn }))
  await page.route('**/api/v1/identity/accounts/access-check-capability', route => reply(route, { allowed: false }))
  await page.route(path + '/agents', route => reply(route, { subjectId: accounts[0].id, canManage: true,
    rule: 'listed', manageReason: null, toolsLabel: 'Gmail tools', agents: [{ ...agent, allowed }] }))
  await page.route(path + '/agents/' + id, route => {
    calls.push(route.request().postDataJSON())
    allowed = calls.at(-1).allowed
    return reply(route, { subjectId: accounts[0].id, agent: { ...agent, allowed } })
  })
  await page.route(path + '/mail-sync', route => reply(route, { canManage: false,
    pollIntervalMinutes: 15, defaultPollIntervalMinutes: 10 }))
  await tap('account-0')
  await visible('hidden')
  await tap('agents')
  await tap(id)
  await page.waitForFunction(id => window.probe.screen.sheet.items.some(row => row.id === id && row.checked), id)
  assert.deepEqual(calls, [{ allowed: true }])
  await tap('exit-panel')
  await tap('sync')
  await notice('every')
  await tap('exit-panel')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.ok(await page.evaluate(() => window.probe.screen.items.every(row => row.id !== 'check')))
  await page.route('**/api/v1/workflows/settings/scoped?*', route => reply(route, { settings: [] }))
  await page.goto(base + '/admin/personal/accounts?connected=slack')
  await visible('slack')
  await visible('notice')
  await page.waitForFunction(() => location.search === '?tab=chat')
  await tap('tab', 'apps')
  await visible('browse')
  await tap('tab', 'mail')
  await visible('calendar-help')
  await visible('empty')
  assert.ok(await page.evaluate(() => window.probe.screen.items.every(row => row.id !== 'account-0')))
  await tap('google')
  await visible('account-0')
  assert.equal(grants.length, 1)
  // A detail response for a different team must be discarded even when its
  // account ID matches the address and the member belongs to both teams.
  // The parent list can also mount behind the account. Keep its catalogue
  // in the selected team and return the conflicting owner on the detail only.
  await page.route('**/api/v1/comms/email-signature/catalog', route => reply(route, {
    signatureId: null, canManageOrganization: true, canManageTeam: true, canChoose: true, templates: [], images: [],
  }))
  await page.route('**/api/v1/identity/accounts?scope=*', route => reply(route, { accounts: [] }))
  detail = { ...accounts[0], scope: 'team', owner: { kind: 'team', teamId: id, name: 'Other studio' } }
  for (const section of ['connections', 'personal/accounts', 'email-addresses']) {
    await page.goto(base + '/admin/' + section + '/' + subject)
    await visible('missing')
    const content = await page.evaluate(() => JSON.stringify(window.probe.screen))
    assert.ok(!content.includes('Other studio') && !content.includes(detail.label))
  }
  for (const address of [
    'google?reviewChannel=team', 'google/' + subject, 'accounts?tab=mail', 'accounts/' + subject,
  ]) {
    await opensInSettings({ page, base }, address)
  }
}
