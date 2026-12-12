import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'
import { ids } from '../read-cache/menu-fixture.mjs'
import { externalA, externalB, externalOrg, me, teamA, tokenA, tokenB } from './fixtures.mjs'

// Tauri keeps the last opened URL and returns it on every get_current call.
// A new open event can legitimately carry exactly the same URL.
const sourceLink = 'https://source.nessie.works/source/admin/email-addresses/new?clients=1'
const slot = '0123456789abcdef'
export const prepareDesktopClients = async (context, { startup = 'launch' } = {}) => {
  await context.addCookies([{ url: ADMIN_URL, name: 'nessie_refresh_' + slot, value: 'source-session', httpOnly: true }])
  await context.addInitScript(({ startup, sourceLink, slot, tokenA }) => {
    window.__nessieDesktopPlatform = 'macos'
    window.__nessieNativeAdminOrigin = location.origin
    if (!localStorage.getItem('desktop-clients-seeded')) {
      localStorage.setItem('desktop-clients-seeded', 'true')
      localStorage.setItem('nessie.admin.token', tokenA)
      localStorage.setItem('nessie.admin.account-slot', JSON.stringify({ token: tokenA, slot }))
    }
    const callbacks = new Map()
    let nextId = 0
    let openUrl
    window.desktopLaunchReads = 0
    const release = new Promise(resolve => { window.releaseLaunchReads = resolve })
    window.openSourceLinkAgain = () => callbacks.get(openUrl)({ payload: [sourceLink] })
    window.__TAURI_INTERNALS__ = {
      transformCallback(handler) { callbacks.set(++nextId, handler); return nextId },
      unregisterCallback(id) { callbacks.delete(id) },
      async invoke(command, args) {
        if (command === 'plugin:event|listen') {
          if (args.event === 'deep-link://new-url') openUrl = args.handler
          return args.handler
        }
        if (command === 'plugin:deep-link|get_current') {
          window.desktopLaunchReads += 1
          if (startup !== 'launch') {
            window.openSourceLinkAgain()
            await release
            if (startup === 'failed-read') throw new Error('Startup URL unavailable')
            return ['https://stale.nessie.works/stale/admin/email-addresses']
          }
          if (window.desktopLaunchReads > 1) await release
          return [sourceLink]
        }
      },
    }
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
  }, { startup, sourceLink, slot, tokenA })
  const switches = []
  const clientsReads = []
  const linkHosts = []
  const products = new Map([teamA, ids.team].map(team => [
    team, createSidebarMenuFixtures({ session: () => me(team, true) }),
  ]))
  await context.route('**/api/**', async route => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    const headers = await req.allHeaders()
    const bearer = headers.authorization
    const team = bearer === 'Bearer ' + tokenA ? teamA : ids.team
    const json = data => route.fulfill({ json: { data } })
    if (pathname === '/api/hosts/team') {
      linkHosts.push(new URL(req.url()).searchParams.get('host'))
      return json({ team: { externalOrgId: externalOrg, externalTeamId: externalA } })
    }
    if (pathname === '/api/auth/session') {
      const body = req.postDataJSON()
      assert.equal(body.teamSession, true)
      const target = body.expectedTeam.teamId
      assert.equal(body.expectedTeam.organizationId, externalOrg)
      assert.equal(headers['x-nessie-account-slot'], slot)
      assert([externalA, externalB].includes(target))
      assert.equal(bearer, 'Bearer ' + (target === externalB ? tokenA : tokenB))
      const previous = target === externalB ? 'source-session' : 'target-session'
      assert(headers.cookie?.includes('nessie_refresh_' + slot + '=' + previous))
      switches.push(target)
      const payload = target === externalB
        ? { token: tokenB, me: me(ids.team, true) }
        : { token: tokenA, me: me(teamA, true) }
      return route.fulfill({ headers: { 'Set-Cookie': 'nessie_refresh_' + slot + '='
        + (target === externalB ? 'target-session' : 'source-session') + '; HttpOnly; Path=/' },
        json: { data: payload } })
    }
    if (pathname === '/api/v1/identity/accounts') return json({ accounts: [] })
    if (pathname === '/api/v1/comms/overview/queue') return json({
      counts: { open: 0, assigned: 0, unassigned: 0 }, page: 1, pageCount: 1, rows: [],
    })
    if (pathname === '/api/v1/comms/overview/trend') return json({
      days: [], totals: { opened: 0, closed: 0 }, previous: { opened: 0, closed: 0 },
    })
    if (pathname === '/api/v1/comms/overview/team') {
      assert([tokenA, tokenB].some(token => bearer === 'Bearer ' + token))
      clientsReads.push(team)
      return json({ members: [{ userId: ids.user, uoaSub: null, openAssigned: 1,
        label: team === teamA ? 'Source team agent' : 'Selected team agent' }] })
    }
    return products.get(team).respond(route)
  })
  return { switches, clientsReads, linkHosts }
}

// Let pending native reads finish, then wait for a fresh authorized session read
// from the same resume event the app handles when the window comes back.
const resumeAfterStartupRead = page => Promise.all([
  page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/me' && response.ok()),
  page.evaluate(() => {
    window.releaseLaunchReads()
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  }),
])

export const verifyDesktopClients = async (context, startup) => {
  const { switches, clientsReads, linkHosts } = await prepareDesktopClients(context, { startup })
  const page = await context.newPage()
  page.setDefaultTimeout(40_000)
  await page.routeWebSocket('**/*', socket => socket.onMessage(() => {}))
  await page.goto(ADMIN_URL + '/channels', { waitUntil: 'domcontentloaded', timeout: 120_000 })
  const dialog = page.getByRole('dialog', { name: 'Connect email' })
  await dialog.waitFor({ timeout: 120_000 })
  if (startup !== 'launch') {
    await resumeAfterStartupRead(page)
    assert.deepEqual(linkHosts, ['source.nessie.works'])
    assert.equal(await dialog.isVisible(), true)
    assert.equal(await page.getByText('Sign-in couldn’t be completed. Try again.').count(), 0)
    assert.equal(await page.evaluate(() => window.desktopLaunchReads), 1)
    return
  }
  await dialog.getByPlaceholder('name@company.com').fill('unfinished@example.test')
  const picker = page.getByRole('button', { name: 'Switch team', exact: true }).filter({ visible: true })
  const box = await picker.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await dialog.waitFor({ state: 'hidden' })
  await picker.click()
  await page.getByRole('menu').getByRole('button', { name: 'Selected B, Fixture organisation', exact: true }).click()
  await page.getByTitle('Team: Selected B', { exact: true }).filter({ visible: true }).waitFor()
  await page.waitForURL(url => url.pathname.startsWith('/channels'))
  await page.getByRole('link', { name: 'Clients', exact: true }).filter({ visible: true }).first().click()
  await page.waitForURL(url => url.pathname === '/comms/dashboard')
  await page.getByText('Selected team agent', { exact: true }).first().waitFor()
  await resumeAfterStartupRead(page)
  assert.equal(await page.evaluate(() => window.desktopLaunchReads), 1, 'A team switch must not reread the launch URL')
  assert.equal(new URL(page.url()).pathname, '/comms/dashboard')
  assert.equal(await picker.getAttribute('title'), 'Team: Selected B')
  assert.equal(await dialog.count(), 0)
  assert.deepEqual(switches, [externalB])
  assert.deepEqual([...new Set(clientsReads)], [ids.team], 'Only the selected team authorized the dashboard')
  await page.evaluate(() => window.openSourceLinkAgain())
  await dialog.waitFor()
  assert.equal(await picker.getAttribute('title'), 'Team: Source A')
  assert.deepEqual(switches, [externalB, externalA])
  assert.equal(await page.evaluate(() => window.desktopLaunchReads), 1)
  console.log('Desktop Clients stayed in the selected team. A fresh open of the original link returned to its team.')
}
