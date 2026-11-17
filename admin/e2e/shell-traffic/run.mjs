import { createServer } from 'node:http'
import { once } from 'node:events'
// Real shell in Chromium, with its HTTP boundary supplied by the shared fixture.
import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_PORT, API_URL, adminMode } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'
import { AgentIdentityRecordSchema } from '@nessie/schemas'

const baseline = createSidebarMenuFixtures()
const fixtureRead = async (path) => {
  let data
  await baseline.respond({
    request: () => ({ url: () => `http://fixture.test${path}`, method: () => 'GET' }),
    fulfill: async (response) => { data = response.json?.data },
  })
  return data
}
const directory = {
  refusals: {}, people: await fixtureRead('/api/users'), products: [], retiredAgentIds: [],
  channels: await fixtureRead('/api/channels'), projects: await fixtureRead('/api/projects'),
  teams: await fixtureRead('/api/teams'), favorites: await fixtureRead('/api/favorites'),
  personalAssistant: await fixtureRead('/api/personal-assistant'),
  agentIdentities: AgentIdentityRecordSchema.array().parse(await fixtureRead('/api/agents?scope=all')),
}
let server
let browser
let streamServer
try {
  await assertFreshServersAvailable()
  let headReleased = false
  streamServer = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'x-nessie-realtime-head': '1',
      'access-control-allow-origin': ADMIN_URL, 'access-control-allow-credentials': 'true',
      'access-control-allow-headers': 'authorization,last-event-id',
      'access-control-expose-headers': 'x-nessie-realtime-head' })
    if (request.method === 'OPTIONS') return response.end()
    setTimeout(() => {
      headReleased = true
      response.write(request.headers['last-event-id'] ? ': keepalive\n\n' : 'id: 77\nevent: realtime.cursor\ndata: {}\n\n')
    }, 100)
    const keepalive = setInterval(() => response.write(': keepalive\n\n'), 15_000)
    response.on('close', () => clearInterval(keepalive))
  }).listen(API_PORT, '127.0.0.1')
  await once(streamServer, 'listening')
  server = await startAdmin()
  const html = await (await fetch(ADMIN_URL)).text()
  assert.match(html, adminMode() === 'preview' ? /\/admin-assets\// : /@vite\/client/)
  browser = await launchBrowser()
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const me = baseline.me()
  const claims = { sub: me.user.id, org: me.context.organizationId,
    proj: me.context.projectId, team: me.context.teamId, exp: Math.floor(Date.now() / 1000) + 3600 }
  const token = `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture`
  await context.addInitScript(value => localStorage.setItem('nessie.admin.token', value), token)
  const requests = []
  const streams = []
  const attention = { sessionMe: me, billingAccess: await fixtureRead('/api/billing/access'),
    summary: await fixtureRead('/api/alerts/summary'), unreadDirectMessages: { items: [] },
    threadActivity: await fixtureRead('/api/threads/activity'), presence: { users: [] },
    archiveAccess: { visible: false, canArchive: false }, failedWorkflowRuns: [], banner: null,
    news: { articles: [], notificationsMuted: false, unreadCount: 0 }, billingAttention: { ok: true }, refusals: {} }
  await context.route('**/api/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/api/events/stream') {
      streams.push({ start: url.searchParams.get('start'), cursor: request.headers()['last-event-id'] })
      return route.continue({ url: API_URL + url.pathname + url.search })
    }
    requests.push(url.pathname)
    if (url.pathname === '/api/shell/attention') return route.fulfill({ json: { data: attention } })
    if (url.pathname === '/api/shell/heartbeat') return route.fulfill({ json: { data: { ok: true } } })
    if (url.pathname === '/api/shell/directory') {
      assert.ok(headReleased, 'the directory snapshot starts after the stream head acknowledgement')
      return route.fulfill({ json: { data: directory } })
    }
    return baseline.respond(route)
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}/admin/agents`, { waitUntil: 'domcontentloaded' })
  await page.locator('#admin-shell-main').waitFor({ timeout: 90_000 })
  await page.waitForTimeout(1_000)
  const count = path => requests.filter(value => value === path).length
  assert.equal(count('/api/shell/directory'), 1)
  for (const path of ['/api/channels', '/api/projects', '/api/teams', '/api/favorites',
    '/api/personal-assistant', '/api/agents/identities', '/api/agents/retired-identities', '/api/integrations/products']) {
    assert.equal(count(path), 0, `${path} must resolve from the composite seed`)
  }
  assert.equal(count('/api/users/display'), 0, 'display people resolve from the composite')
  assert.equal(count('/api/users'), 0, 'cold shell does not fetch an addressing roster')
  assert.equal(count('/api/shell/attention'), 1)
  for (const path of ['/api/alerts/summary', '/api/direct-messages/unread', '/api/threads/activity',
    '/api/presence', '/api/news/summary', '/api/announcements/banner', '/api/workflow-runs']) {
    assert.equal(count(path), 0, path + ' must resolve from the attention carrier')
  }
  const idleStart = requests.length
  await page.waitForTimeout(60_100)
  const idleRequests = requests.slice(idleStart)
  assert.ok(idleRequests.length <= 4, JSON.stringify(idleRequests))
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(100) // The one lifecycle clear is expected.
  const hiddenStart = requests.length
  await page.waitForTimeout(60_100)
  assert.deepEqual(requests.slice(hiddenStart), [], 'hidden tabs have no recurring shell traffic')
  assert.equal(count('/api/alerts'), 0, 'a closed bell does not fetch its rows')
  assert.equal(count('/api/presence/heartbeat'), 0)
  assert.equal(count('/api/push-surfaces/heartbeat'), 0)
  assert.ok(count('/api/shell/heartbeat') >= 1)
  assert.equal(streams[0]?.start, 'head')
  assert.equal(streams[0]?.cursor, undefined)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ directoryRequests: 1, duplicateDirectoryReads: 0,
    idleRequests, hiddenRecurringRequests: 0, closedBellReads: 0, heartbeatRequests: count('/api/shell/heartbeat'), firstStream: streams[0] }))
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  assert.equal(count('/api/users'), 0, 'an idle shell never loads the recipient roster')
  const recipientRead = page.waitForResponse(response => new URL(response.url()).pathname === '/api/users')
  await page.getByRole('button', { name: 'Create new', exact: true }).click()
  await page.getByRole('menu', { name: 'Create', exact: true })
    .getByRole('button', { name: 'Message Start a new direct message', exact: true }).click()
  await page.waitForURL('**/channels/new')
  await recipientRead
  await page.waitForTimeout(200)
  assert.equal(count('/api/users'), 1, 'opening the DM recipient picker makes one current-roster read')
  await context.close()
} finally {
  await browser?.close()
  streamServer?.closeAllConnections()
  await new Promise(resolve => streamServer ? streamServer.close(resolve) : resolve())
  if (server) await stopProcess(server)
}
