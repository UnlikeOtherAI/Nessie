// Real shell in Chromium, with its HTTP boundary supplied by the shared fixture.
import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, adminMode } from '../navigation/lib/config.mjs'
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
  channels: await fixtureRead('/api/channels'), projects: await fixtureRead('/api/projects'),
  teams: await fixtureRead('/api/teams'), favorites: await fixtureRead('/api/favorites'),
  personalAssistant: await fixtureRead('/api/personal-assistant'),
  agentIdentities: AgentIdentityRecordSchema.array().parse(await fixtureRead('/api/agents?scope=all')),
}
let server
let browser
try {
  await assertFreshServersAvailable()
  server = await startAdmin()
  const html = await (await fetch(ADMIN_URL)).text()
  assert.match(html, adminMode() === 'preview' ? /\/assets\// : /@vite\/client/)
  browser = await launchBrowser()
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const me = baseline.me()
  const claims = { sub: me.user.id, org: me.context.organizationId,
    proj: me.context.projectId, team: me.context.teamId, exp: Math.floor(Date.now() / 1000) + 3600 }
  const token = `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.fixture`
  await context.addInitScript(value => localStorage.setItem('nessie.admin.token', value), token)
  const requests = []
  const streams = []
  let headReleased = false
  await context.route('**/api/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/api/events/stream') {
      streams.push({ start: url.searchParams.get('start'), cursor: request.headers()['last-event-id'] })
      if (!request.headers()['last-event-id']) {
        await new Promise(resolve => setTimeout(resolve, 100))
        headReleased = true
      }
      return route.fulfill({ body: request.headers()['last-event-id'] ? ': keepalive\n\n' : 'id: 77\nevent: realtime.cursor\ndata: {}\n\n',
        headers: { 'content-type': 'text/event-stream', 'x-nessie-realtime-head': '1' } })
    }
    requests.push(url.pathname)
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
    '/api/personal-assistant', '/api/agents/identities']) {
    assert.equal(count(path), 0, `${path} must resolve from the composite seed`)
  }
  assert.equal(count('/api/alerts'), 0, 'a closed bell does not fetch its rows')
  assert.equal(count('/api/presence/heartbeat'), 0)
  assert.equal(count('/api/push-surfaces/heartbeat'), 0)
  assert.ok(count('/api/shell/heartbeat') >= 1)
  assert.equal(streams[0]?.start, 'head')
  assert.equal(streams[0]?.cursor, undefined)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ directoryRequests: 1, duplicateDirectoryReads: 0,
    closedBellReads: 0, heartbeatRequests: count('/api/shell/heartbeat'), firstStream: streams[0] }))
  await context.close()
} finally {
  await browser?.close()
  if (server) await stopProcess(server)
}
